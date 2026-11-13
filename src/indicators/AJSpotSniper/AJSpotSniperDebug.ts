//======================================================
// src/indicators/AJSpotSniper/AJSpotSniperDebug.ts
// Live parity check. In the browser console run:
//     ajSpotSniperDebug()
// It prints, per chart that has AJ-SPOT+SNIPER on:
//   - every trade (entry / SL / TP1-3 / trailing / exit / status, re-entry flag)
//   - every anchored level segment drawn on the chart (entry / SL staircase / T1-T3)
//   - the values the AJ Institutional Dashboard shows (DashboardFormatter)
//   - a PASS / FAIL table: dashboard value vs the line drawn on the chart
//======================================================

import { DashboardFormatter } from "../../dashboard/DashboardFormatter";
import type { AJSpotSniperHostResult } from "./AJSpotSniperHost";

interface Snapshot {
    chartId: string;
    symbol: string;
    at: string;
    result: AJSpotSniperHostResult;
}

const snapshots = new Map<string, Snapshot>();

function levelOf(
    result: AJSpotSniperHostResult,
    tradeId: number,
    suffix: string
): string {
    const z = result.tradeLevels.find(q => q.id === `tl-${tradeId}-${suffix}`);
    return z ? z.price.toFixed(2) : "(no line)";
}

function report(): Record<string, unknown> {

    const out: Record<string, unknown> = {};

    snapshots.forEach((snap, chartId) => {

        const r = snap.result;
        const trades = r.sniper ? r.sniper.trades : [];
        const panel = r.runtimePanel ?? {};
        const view = DashboardFormatter.format(panel);

        const tradeRows = trades.map(t => ({
            id: t.id,
            kind: t.isReEntry ? `RE-ENTRY of #${t.parentId}` : "ENTRY",
            entry: t.entry.toFixed(2),
            SL: t.sl0.toFixed(2),
            TP1: t.t1.toFixed(2),
            TP2: t.t2.toFixed(2),
            TP3: t.t3.toFixed(2),
            stopNow: t.slPath.length ? (t.exit ?? t.sl).toFixed(2) : "-",
            stopMoves: t.slPath.length,
            status: t.status,
            exit: t.exit !== null ? t.exit.toFixed(2) : "open"
        }));

        const lineRows = r.tradeLevels.map(z => ({
            id: z.id,
            kind: z.kind,
            tag: z.label || "(no tag)",
            price: z.price.toFixed(2),
            from: new Date(z.from * 1000).toLocaleTimeString(),
            to: new Date(z.to * 1000).toLocaleTimeString()
        }));

        // dashboard shows the ORIGINAL trade in the main columns (a re-entry has its own columns)
        const latest = trades.length ? trades[trades.length - 1] : null;
        const main = latest && latest.isReEntry && latest.parentId !== null
            ? trades[latest.parentId - 1]
            : latest;

        const parity = main
            ? [
                ["entry", view.entry, levelOf(r, main.id, "entry")],
                ["SL", view.stop, levelOf(r, main.id, "sl-0")],
                ["TP1", view.tp1, levelOf(r, main.id, "T1")],
                ["TP2", view.tp2, levelOf(r, main.id, "T2")],
                ["TP3", view.tp3, levelOf(r, main.id, "T3")],
                ...(latest && latest.isReEntry
                    ? [
                        ["RE-ENTRY", view.reEntry, levelOf(r, latest.id, "entry")],
                        ["RE-SL", view.reEntrySL, levelOf(r, latest.id, "sl-0")]
                    ]
                    : [])
            ].map(([field, dash, chart]) => ({
                field,
                dashboard: dash,
                chartLine: chart,
                result: dash === chart ? "PASS" : "FAIL"
            }))
            : [];

        console.group(`AJ-SPOT+SNIPER  ${snap.symbol}  (chart ${chartId})  @ ${snap.at}`);
        console.log("stats", r.sniper ? r.sniper.stats : null, "| engineState", panel.engineState);
        console.table(tradeRows);
        console.table(lineRows);
        console.log("dashboard view", view);
        console.table(parity);
        console.groupEnd();

        out[chartId] = { symbol: snap.symbol, trades: tradeRows, lines: lineRows, dashboard: view, parity };
    });

    if (snapshots.size === 0) {
        console.log("AJ-SPOT+SNIPER: no chart has the indicator enabled (or it has no result yet).");
    }
    return out;
}

export function recordSniperDebug(
    chartId: string,
    symbol: string,
    result: AJSpotSniperHostResult | null
): void {

    if (!result || !result.sniper) {
        snapshots.delete(chartId);
    } else {
        snapshots.set(chartId, { chartId, symbol, at: new Date().toLocaleTimeString(), result });
    }

    const w = window as unknown as { ajSpotSniperDebug?: () => Record<string, unknown> };
    if (!w.ajSpotSniperDebug) {
        w.ajSpotSniperDebug = report;
    }
}
