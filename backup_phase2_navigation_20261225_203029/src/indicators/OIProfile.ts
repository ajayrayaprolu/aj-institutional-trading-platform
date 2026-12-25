// File : src/indicators/OIProfile.ts
//======================================================
// OI Profile
//
// Horizontal open-interest bars at every strike, anchored to the right edge of
// the chart: Call OI (red) above each strike line, Put OI (green) below it.
// Hovering a bar shows Expiry, Strike, CE OI, CE OI Chg, PE OI and PE OI Chg.
//
// Settings (same as the TradingView one):
//   OI Change     - draw the change in OI instead of the OI itself
//   Strikes Count - strikes shown on each side of the current price
//
// Intended for index charts. Data comes from OIProfileSource; until a real
// provider is registered it shows the reason in the menu instead of fake numbers.
//======================================================
import type { Candle } from "../types/Candle";
import type { IndicatorContext, IndicatorMeta, IndicatorParams, IndicatorPlot } from "./_catalog/IndicatorMeta";
import { OIProfileSource } from "./_catalog/OIProfileSource";
import { underlyingForChart } from "./_catalog/OIProfileProvider"; // OI-INDEX-FIX-V1

export const meta: IndicatorMeta = {
    id: "OIPROFILE",
    name: "OI Profile",
    category: "Volume",
    pane: "overlay",
    description: "Open interest by strike (Call red, Put green) with a hover box. Use on index charts.",
    params: [
        { key: "showChange", label: "OI Change", type: "boolean", default: false },
        { key: "strikesCount", label: "Strikes Count", type: "number", default: 20, min: 1, max: 60 }
    ]
};

// symbols already reported once in the console (not an index chart)
const skippedSymbols = new Set<string>();

// Option / future names: "NIFTY 01DEC 25600CE", "NIFTY 01DEC 25700 CE", "NIFTY DEC FUT" ...
function isContractName(symbol: string): boolean {
    return /\d\s*(?:CE|PE)$|FUT$/i.test(String(symbol ?? "").trim());
}

// A broker id rather than a name: "NSE_40000001", "NSE|26000", "256265".
function looksLikeBrokerId(symbol: string): boolean {
    return /\d{4,}/.test(String(symbol ?? ""));
}

export function plot(candles: readonly Candle[], params: IndicatorParams, ctx?: IndicatorContext): IndicatorPlot {
    if (!ctx || !candles.length) {
        return { series: [], notice: "Waiting for chart data" };
    }

    // OI Profile is for index charts only. An option or future (name ends in CE / PE / FUT) draws
    // nothing and shows no warning, and so does a plain stock name. A broker id that is not recognised as
    // an index (for example NSE_40000001) shows its name in the menu, so an index chart cannot fail silently.
    const underlying = underlyingForChart(ctx.symbol, ctx.spot);
    if (underlying === null) {
        if (!skippedSymbols.has(ctx.symbol)) {
            skippedSymbols.add(ctx.symbol);
            console.info("[OIProfile] not recognised as an index:", ctx.symbol);
        }
        if (isContractName(ctx.symbol) || !looksLikeBrokerId(ctx.symbol)) return { series: [] };
        return { series: [], notice: "OI unavailable: chart symbol \"" + ctx.symbol + "\" is not recognised as an index" };
    }
    const { snapshot, error } = OIProfileSource.getStatus(ctx);
    if (!snapshot) {
        // the menu text always names the symbol, broker and index that were used
        const where = "[" + underlying + " | " + (ctx.datasource || "no broker") + "] ";
        return {
            series: [],
            notice: error
                ? "OI unavailable " + where + error.replace(/^No OI source available\.\s*/, "")
                : "Loading OI profile " + where
        };
    }
    return {
        series: [{
            kind: "oiProfile",
            id: "oi-profile",
            snapshot,
            spot: ctx.spot,
            showChange: Boolean(params.showChange),
            strikesCount: Math.max(1, Math.floor(Number(params.strikesCount)))
        }],
        notice: snapshot.demo
            ? "DEMO DATA - option-chain feed not connected"
            : error
                ? `OI data is stale: ${error}`
                : snapshot.source
                    ? "OI from " + snapshot.source + " (this chart's broker has no OI for " + underlying + ")"
                    : undefined
    };
}
