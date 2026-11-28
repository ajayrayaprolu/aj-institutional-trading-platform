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
import { canonicalIndexUnderlying } from "./_catalog/OIProfileProvider";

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

export function plot(candles: readonly Candle[], params: IndicatorParams, ctx?: IndicatorContext): IndicatorPlot {
    if (!ctx || !candles.length) {
        return { series: [], notice: "Waiting for chart data" };
    }

    // OI Profile is for index charts only. On an option, future or stock chart it draws nothing,
    // shows no warning and does not call the server.
    if (canonicalIndexUnderlying(ctx.symbol) === null) {
        if (!skippedSymbols.has(ctx.symbol)) {
            skippedSymbols.add(ctx.symbol);
            console.info("[OIProfile] skipped, not an index chart:", ctx.symbol);
        }
        return { series: [] };
    }
    const { snapshot, error } = OIProfileSource.getStatus(ctx);
    if (!snapshot) {
        return { series: [], notice: error ? `OI unavailable: ${error}` : "Loading OI profile..." };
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
                : undefined
    };
}
