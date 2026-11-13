//=====================================
// src/services/TelegramNotifier.ts
//=====================================
//
// Decides WHEN to send a Telegram message; the server
// (telegramRoute.js) owns the bot token and the message text.
//
// Option charts only: the chart symbol must look like
// "NIFTY 06OCT 22550PE" (the canonical option format).
//
//   ENTRY  - first time a valid trade (SL < entry < TP1) is suggested
//   TARGET - when the option's last candle high reaches TP1 / TP2 / TP3
//
// Sent-state is kept in localStorage, so a page refresh or a second
// chart on the same option never repeats a message.
//
// Two indicators feed this notifier: AJ Indicator ("ajindicator") and
// AJ Spot+Sniper ("ajspotsniper"). Their sent-state is namespaced per
// source, so each keeps its own entry/target history and both can
// announce the same option contract independently. The ON/OFF switch
// stays shared ("ajTelegramEnabled") so one toggle governs both.
//=====================================

import { getMarketStateFor } from "@/core/MarketCalendar";
const ENDPOINT = "/api/telegram/signal";
const ENABLED_KEY = "ajTelegramEnabled";
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 30000;
const TRADE_TTL_MS = 2 * 24 * 60 * 60 * 1000;

/** Which indicator produced a tick. Sent-state is namespaced per source. */
export type TelegramSource = "ajindicator" | "ajspotsniper";

const TRADES_KEY_PREFIX = "ajTelegramTrades";
const tradesKey = (source: TelegramSource): string =>
    `${TRADES_KEY_PREFIX}:${source}`;

type Stage = "entry" | "t1" | "t2" | "t3";

export interface OptionParts {
    underlying: string;
    expiry: string;
    strike: number;
    optionType: "CE" | "PE";
}

export interface TelegramTick {
    symbol: string;
    /**
     * Which indicator produced this tick. Defaults to "ajindicator" when
     * omitted, so existing call sites keep working unchanged.
     */
    source?: TelegramSource;
    entry: number;
    stopLoss: number;
    tps: number[];
    executionAllowed: boolean;
    price: number | null;
    high: number | null;
    low: number | null;
}

interface TradeRecord {
    symbol: string;
    opt: OptionParts;
    contract: string;
    planKey: string;
    entry: number;
    stopLoss: number;
    tps: number[];
    createdAt: number;
    closed: boolean;
    sent: Record<Stage, boolean>;
    fails: Record<Stage, number>;
}

export function parseOptionSymbol(symbol: string): OptionParts | null {

    const m = /^([A-Z0-9&-]+)\s+(\d{1,2}[A-Z]{3})\s+(\d+(?:\.\d+)?)\s*(CE|PE)$/.exec(
        String(symbol ?? "").trim().toUpperCase()
    );

    if (!m) {
        return null;
    }

    return {
        underlying: m[1],
        expiry: m[2],
        strike: Number(m[3]),
        optionType: m[4] as "CE" | "PE"
    };
}

function contractKey(o: OptionParts): string {
    return [o.underlying, o.expiry, o.strike, o.optionType].join("|");
}
function loadTrades(source: TelegramSource): Record<string, TradeRecord> {
    try {
        const raw = window.localStorage.getItem(tradesKey(source));
        const parsed = raw ? JSON.parse(raw) : {};
        const now = Date.now();
        const kept: Record<string, TradeRecord> = {};

        Object.keys(parsed ?? {}).forEach((key) => {
            if (now - Number(parsed[key]?.createdAt ?? 0) < TRADE_TTL_MS) {
                kept[key] = parsed[key];
            }
        });

        return kept;
    } catch {
        return {};
    }
}

/** Everything that is kept per indicator, so the two never share sent-state. */
interface SourceState {
    trades: Record<string, TradeRecord>;
    idleSeen: Set<string>;
    lastTick: Record<string, {
        executionAllowed: boolean;
        entry: number;
        stopLoss: number;
        tp1: number;
        price: number;
        at: number;
    }>;
}

function newSourceState(source: TelegramSource): SourceState {
    return {
        trades: loadTrades(source),
        idleSeen: new Set<string>(),
        lastTick: {}
    };
}

class TelegramNotifierImpl {

    private states: Record<TelegramSource, SourceState> = {
        ajindicator: newSourceState("ajindicator"),
        ajspotsniper: newSourceState("ajspotsniper")
    };

    isEnabled(): boolean {
        try {
            return window.localStorage.getItem(ENABLED_KEY) !== "0";
        } catch {
            return true;
        }
    }

    setEnabled(enabled: boolean) {
        try {
            window.localStorage.setItem(ENABLED_KEY, enabled ? "1" : "0");
        } catch {
            // ignore
        }
    }

    async sendTest(source?: TelegramSource): Promise<boolean> {
        return this.post({ type: "TEST", source: source ?? "" });
    }

    // Same request as sendTest(), but returns a short reason for the Test button.
    // The source is echoed back into the message so the operator can see which
    // indicator the connection was tested for.
    async testDetailed(source?: TelegramSource): Promise<string> {

        try {

            const response = await fetch(ENDPOINT, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ type: "TEST", source: source ?? "" })
            });

            if (response.ok) {
                return "sent \u2713";
            }

            let detail = "";

            try {
                const body = await response.json();
                detail = body?.error ? " - " + String(body.error) : "";
            } catch {
                // no JSON body: the reply came from a proxy, not from our route
            }

            let hint = "";

            if (response.status === 404) {
                hint = " (route not mounted - restart the server)";
            } else if (response.status === 502 && detail === "") {
                hint = " (server not reachable - is it running?)";
            }

            return "failed: HTTP " + response.status + detail + hint;

        } catch {

            return "failed: could not reach the server";

        }

    }
    // Snapshot of the latest tick from each indicator and option symbol.
    // This is UI-only state; it does not send Telegram messages.
    getStatus(): Array<{ source: TelegramSource; symbol: string; line: string }> {
        const result: Array<{ source: TelegramSource; symbol: string; line: string }> = [];

        (["ajindicator", "ajspotsniper"] as TelegramSource[]).forEach((source) => {
            const state = this.states[source];

            Object.entries(state.lastTick).forEach(([symbol, tick]) => {
                const priceText = Number.isFinite(tick.price)
                    ? tick.price.toLocaleString("en-IN")
                    : "n/a";

                const line = tick.executionAllowed
                    ? `Signal active Â· Entry ${tick.entry} Â· SL ${tick.stopLoss} Â· TP1 ${tick.tp1} Â· LTP ${priceText}`
                    : `Watching Â· LTP ${priceText}`;

                result.push({ source, symbol, line });
            });
        });

        return result;
    }
    // One line per option chart seen so far (shown in the Alerts panel).
    // Both indicators are reported; each line carries its source so the
    // panel can label which indicator is watching that contract.
    onTick(t: TelegramTick) {

        const source: TelegramSource = t.source ?? "ajindicator";
        const state = this.states[source];

        state.lastTick[t.symbol] = {
            executionAllowed: t.executionAllowed,
            entry: t.entry,
            stopLoss: t.stopLoss,
            tp1: t.tps[0],
            price: t.price ?? NaN,
            at: Date.now()
        };


        // Keep the latest watcher tick visible, but suppress trade processing
        // when the symbol's market is closed or on a configured holiday.
        const marketState = getMarketStateFor(t.symbol);
        if (!marketState.open) {
            return;
        }
        if (!this.isEnabled()) {
            return;
        }

        const opt = parseOptionSymbol(t.symbol);

        if (!opt) {
            return; // not an option chart
        }

        //--------------------------------------------------
        // A) existing trades on this chart's option:
        //    deliver entry (if it failed), then target hits
        //--------------------------------------------------

        const hi = Math.max(
            t.high ?? -Infinity,
            t.price ?? -Infinity
        );

        const lo = Math.min(
            t.low ?? Infinity,
            t.price ?? Infinity
        );

        Object.values(state.trades)
            .filter((r) => r.contract === contractKey(opt) && !r.closed)
            .forEach((rec) => {

                if (!rec.sent.entry) {
                    this.fire(source, rec, "entry");
                    return;
                }

                if (lo <= rec.stopLoss) {
                    rec.closed = true; // stopped out - no more target messages
                    this.save(source);
                    return;
                }

                (["t1", "t2", "t3"] as Stage[]).forEach((stage, i) => {

                    const target = rec.tps[i];

                    if (
                        target > 0 &&
                        !rec.sent[stage] &&
                        hi >= target
                    ) {
                        this.fire(source, rec, stage);
                    }

                });

                if (rec.sent.t3) {
                    rec.closed = true;
                    this.save(source);
                }

            });

        //--------------------------------------------------
        // B) new trade suggested?
        //--------------------------------------------------

        if (!t.executionAllowed) {
            state.idleSeen.add(contractKey(opt)); // idle: no signal
            return;
        }

        const tp1 = t.tps[0];

        const valid =
            t.entry > 0 &&
            t.stopLoss > 0 &&
            tp1 > 0 &&
            t.stopLoss < t.entry &&
            t.entry < tp1;

        if (!valid) {
            state.idleSeen.add(contractKey(opt)); // idle: no valid plan
            return;
        }

        const contract = contractKey(opt);

        const planKey = [t.entry, t.stopLoss, tp1].join("|");

        const history =
            Object.values(state.trades)
                .filter((r) => r.contract === contract);

        // one live trade per contract (also stops the IndStocks chart and
        // the Fyers chart of the same option from each sending an entry)
        if (history.some((r) => !r.closed)) {
            return;
        }

        // the same locked plan already traded and closed - don't re-send it
        if (history.some((r) => r.planKey === planKey)) {
            return;
        }

        const key = contract + "|" + Date.now();
        // A plan that is already active the first time this page sees the
        // contract (page just loaded), or whose price is already past its
        // SL / TP1, is history - record
        // it silently (closed) so it is never announced, now or when
        // executionAllowed flaps off and on again.
        const priceNow = t.price;

        const stale =
            !state.idleSeen.has(contract) ||
            (
                priceNow != null &&
                Number.isFinite(priceNow) &&
                (
                    priceNow <= t.stopLoss ||
                    priceNow >= tp1
                    // (no drift rule: EXECUTED is the trigger, so the signal is fresh)
                )
            );

        const rec: TradeRecord = {
            symbol: t.symbol,
            opt,
            contract,
            planKey,
            entry: t.entry,
            stopLoss: t.stopLoss,
            tps: t.tps.map((v) => (Number.isFinite(v) ? v : 0)),
            createdAt: Date.now(),
            closed: stale,
            sent: { entry: false, t1: false, t2: false, t3: false },
            fails: { entry: 0, t1: 0, t2: 0, t3: 0 }
        };

        state.trades[key] = rec;

        this.fire(source, rec, "entry");
    }

    private fire(source: TelegramSource, rec: TradeRecord, stage: Stage) {

        if (rec.closed) {
            return; // closed/stale records never announce
        }
        rec.sent[stage] = true; // mark first so ticks never double-send
        this.save(source);

        const index = stage === "entry" ? 1 : Number(stage.slice(1));

        const payload =
            stage === "entry"
                ? {
                    type: "ENTRY",
                    source,
                    underlying: rec.opt.underlying,
                    expiry: rec.opt.expiry,
                    strike: rec.opt.strike,
                    optionType: rec.opt.optionType,
                    entry: rec.entry,
                    stopLoss: rec.stopLoss,
                    target: rec.tps[0]
                }
                : {
                    type: "TARGET",
                    source,
                    underlying: rec.opt.underlying,
                    expiry: rec.opt.expiry,
                    strike: rec.opt.strike,
                    optionType: rec.opt.optionType,
                    target: rec.tps[index - 1],
                    targetIndex: index
                };

        void this.post(payload).then((ok) => {

            if (ok) {
                return;
            }

            rec.fails[stage] += 1;

            if (rec.fails[stage] < MAX_RETRIES) {
                setTimeout(() => { // works in Node + browser
                    rec.sent[stage] = false;
                    this.save(source);
                }, RETRY_DELAY_MS);
            }

        });
    }

    private async post(payload: Record<string, unknown>): Promise<boolean> {
        try {
            const response = await fetch(ENDPOINT, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            return response.ok;
        } catch {
            return false;
        }
    }

    private save(source: TelegramSource) {
        try {
            window.localStorage.setItem(
                tradesKey(source),
                JSON.stringify(this.states[source].trades)
            );
        } catch {
            // localStorage unavailable - in-memory state still works this session
        }
    }
}

export const TelegramNotifier = new TelegramNotifierImpl();

