// Results view for the AJ_INDICATOR backtest mode. Other modes keep their own markup.
import { useEffect, useRef } from "react";
import {
    CandlestickSeries, LineSeries, createChart, createSeriesMarkers,
    type SeriesMarker, type Time, type UTCTimestamp
} from "lightweight-charts";
import type { AJReplayResult } from "./AJIndicatorReplayTypes";

const TABS = ["Chart & Signals", "Strategy Performance", "Trades List", "Equity Curve", "Drawdown", "Monthly Analysis"];

// The chart library draws in UTC, so shift into the browser's time zone.
const at = (seconds: number) => (seconds - new Date(seconds * 1000).getTimezoneOffset() * 60) as UTCTimestamp;
const money = (n: number) => `${n < 0 ? "-" : ""}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const EXIT_LABEL = { STOPLOSS: "SL", TP3: "TP3", NEW_DAY: "EOD", TIMEOUT: "TIME", OPEN: "OPEN" };
const tone = (n: number) => ({ color: n >= 0 ? "#00d6a0" : "#fb5366" });

function ReplayChart({ result, view, dark }: { result: AJReplayResult; view: "price" | "equity" | "drawdown"; dark: boolean }) {
    const host = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!host.current) return;
        const grid = dark ? "#1b2940" : "#e6edf5";
        const chart = createChart(host.current, {
            autoSize: true,
            layout: { attributionLogo: false, background: { color: "transparent" }, textColor: dark ? "#91a3bc" : "#61728a" },
            grid: { vertLines: { color: grid }, horzLines: { color: grid } },
            timeScale: { timeVisible: true, secondsVisible: false }
        });

        if (view === "price") {
            const series = chart.addSeries(CandlestickSeries);
            series.setData(result.candles.map(c => ({ time: at(c.time), open: c.open, high: c.high, low: c.low, close: c.close })));
            const markers = result.trades.flatMap(t => {
                const long = t.direction > 0;
                const entry: SeriesMarker<Time> = {
                    time: at(t.entryTime), position: long ? "belowBar" : "aboveBar", shape: long ? "arrowUp" : "arrowDown",
                    color: long ? "#00b894" : "#f59e0b", text: `${long ? "BUY" : "SELL"} ${t.id}`
                };
                if (t.exitReason === "OPEN") return [entry];
                const exit: SeriesMarker<Time> = {
                    time: at(t.exitTime), position: long ? "aboveBar" : "belowBar", shape: "circle",
                    color: t.pnl >= 0 ? "#00b894" : "#fb5366", text: `${EXIT_LABEL[t.exitReason]} ${t.id}`
                };
                return [entry, exit];
            }).sort((a, b) => Number(a.time) - Number(b.time));
            createSeriesMarkers(series, markers);
        } else {
            const values = view === "equity" ? result.equity : result.drawdown.map(v => -v);
            chart.addSeries(LineSeries, { color: view === "equity" ? "#36a3ff" : "#fb5366", lineWidth: 2 })
                .setData(values.map((value, i) => ({ time: at(result.candles[i].time), value })));
        }

        // Open the price chart on recent bars so markers stay readable; scroll or zoom for older ones.
        const bars = result.candles.length;
        if (view === "price" && bars > 200) chart.timeScale().setVisibleLogicalRange({ from: bars - 200, to: bars + 5 });
        else chart.timeScale().fitContent();
        return () => chart.remove();
    }, [result, view, dark]);

    return <div ref={host} style={{ height: view === "price" ? 360 : 280, margin: 8 }} />;
}

export default function AJIndicatorReplayPanels({ result, tab, onTab, dark, capital }: {
    result: AJReplayResult | null; tab: string; onTab: (tab: string) => void; dark: boolean; capital: number;
}) {
    const metrics: [string, string][] = result ? [
        ["Total Return", `${capital ? (result.netPnl / capital * 100).toFixed(2) : "0.00"}%`],
        ["Net P&L (closed)", money(result.netPnl)],
        ["Win Rate", `${result.winRate.toFixed(1)}%`],
        ["Profit Factor", Number.isFinite(result.profitFactor) ? result.profitFactor.toFixed(2) : "∞"],
        ["Max Drawdown", money(result.maxDrawdown)],
        ["Closed Trades", String(result.closedTrades)],
        ["Open Trade P&L", money(result.openPnl)],
        ["Skipped Stale Plans", String(result.skippedStalePlans)]
    ] : [];

    let content = <div className="aj-empty-chart">Run Backtest to replay historical candles through the AJ Indicator.</div>;

    if (result && tab === "Trades List") {
        content = (
            <div style={{ overflowX: "auto", maxHeight: 420, padding: 8 }}>
                <table className="aj-table">
                    <thead><tr>{["ID", "Side", "Entry Time", "Fill", "Plan Entry", "SL", "TP3", "TP1/TP2", "Exit Time", "Exit", "Reason", "Net P&L"].map(h => <th key={h}>{h}</th>)}</tr></thead>
                    <tbody>{result.trades.slice(-200).map(t => (
                        <tr key={t.id}>
                            <td>{t.id}</td>
                            <td>{t.direction > 0 ? "BUY" : "SELL"}</td>
                            <td>{new Date(t.entryTime * 1000).toLocaleString()}</td>
                            <td>{t.entryPrice.toFixed(2)}</td>
                            <td>{t.planEntry.toFixed(2)}</td>
                            <td>{t.stopLoss.toFixed(2)}</td>
                            <td>{t.tp3.toFixed(2)}</td>
                            <td>{t.tp1Hit ? "✓" : "–"}/{t.tp2Hit ? "✓" : "–"}</td>
                            <td>{t.exitReason === "OPEN" ? "—" : new Date(t.exitTime * 1000).toLocaleString()}</td>
                            <td>{t.exitPrice.toFixed(2)}</td>
                            <td>{t.exitReason}</td>
                            <td style={tone(t.pnl)}>{money(t.pnl)}</td>
                        </tr>
                    ))}</tbody>
                </table>
                {result.trades.length > 200 && <div className="aj-status">Latest 200 of {result.trades.length} trades.</div>}
            </div>
        );
    } else if (result && tab === "Monthly Analysis") {
        content = (
            <div style={{ overflowX: "auto", padding: 8 }}>
                <table className="aj-table">
                    <thead><tr><th>Month</th><th>Closed Trades</th><th>Net P&L</th></tr></thead>
                    <tbody>{result.monthly.map(m => <tr key={m.month}><td>{m.month}</td><td>{m.trades}</td><td style={tone(m.pnl)}>{money(m.pnl)}</td></tr>)}</tbody>
                </table>
            </div>
        );
    } else if (result && tab === "Strategy Performance") {
        content = (
            <div className="aj-results">
                <p>{result.candles.length} historical candles from {result.source}; the first {result.warmupBars} are warm-up.</p>
                <p>Engine states per candle: {Object.entries(result.stateCounts).map(([k, v]) => `${k} ${v}`).join(" · ")}</p>
            </div>
        );
    } else if (result) {
        content = <ReplayChart result={result} dark={dark} view={tab === "Equity Curve" ? "equity" : tab === "Drawdown" ? "drawdown" : "price"} />;
    }

    return (
        <div className="aj-bottom">
            <section className="aj-panel">
                <div className="aj-chart-tabs">
                    {TABS.map(x => <button type="button" key={x} className={`aj-btn ${tab === x ? "active" : ""}`} onClick={() => onTab(x)}>{x}</button>)}
                </div>
                {content}
                {result && !result.trades.length && <div className="aj-notice">The AJ engine produced no filled trades in this range.</div>}
            </section>
            <section className="aj-panel">
                <div className="aj-results">
                    <h3>AJ Indicator {result ? "(Historical Replay)" : "(Awaiting Backtest)"}</h3>
                    <div className="aj-metrics">
                        {metrics.map(([k, v]) => <div className="aj-metric" key={k}><span>{k}</span><strong>{v}</strong></div>)}
                    </div>
                    <div className="aj-status">
                        Assumptions: one evaluation per closed candle with default AJ settings, not your chart settings.
                        Fill at that candle's close. Exits use the engine's locked SL and TP3, checked from the next candle,
                        stop first, gaps filled at the open. Non-crypto trades square off at day end; 150-candle time limit.
                        No partial, trailing or re-entry exits. Strategy rules and option legs on this page are not used.
                    </div>
                </div>
            </section>
        </div>
    );
}

