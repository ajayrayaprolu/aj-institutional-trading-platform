//======================================================
// src/indicators/AJIndicator/filters/EntryFilters.ts
// AJ ENTRY FILTERS - AMD Protection + CPR Rejection
//
// Pure, candle-driven. Evaluated only when the matching
// settings toggle is ON and no trade is open.
// direction: 1 = LONG, -1 = SHORT, 0 = none
//======================================================

export interface FilterCandle {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
}

export interface CPRLevels {
    pivot: number;
    bc: number;
    tc: number;
    prevHigh: number;
    prevLow: number;
    prevClose: number;
}

export interface EntryFilterInput {
    candles: readonly FilterCandle[];
    direction: number;
    enableAMD: boolean;
    enableCPR: boolean;
    cprBuffer: number;
    isCrypto: boolean;
}

export interface EntryFilterResult {
    blocked: boolean;
    reasons: string[];
    cpr: CPRLevels | null;
}

//------------------------------------------------------
// TUNABLES
//------------------------------------------------------

const REJECTION_LOOKBACK = 3;
const AMD_SWING_LOOKBACK = 20;
const AMD_SWEEP_LOOKBACK = 3;
const IST_OFFSET_SEC = 19800;

//------------------------------------------------------
// DAY HELPERS (crypto = UTC day, everything else = IST day)
//------------------------------------------------------

function toSeconds(t: number): number {
    return t > 1e12 ? Math.floor(t / 1000) : t;
}

function dayKey(t: number, isCrypto: boolean): number {
    return Math.floor(
        (toSeconds(t) + (isCrypto ? 0 : IST_OFFSET_SEC)) / 86400
    );
}

//------------------------------------------------------
// CPR FROM PREVIOUS DAY
//------------------------------------------------------

export function computeCPR(
    candles: readonly FilterCandle[],
    isCrypto: boolean
): CPRLevels | null {

    if (!candles || candles.length < 2) {
        return null;
    }

    const todayKey =
        dayKey(candles[candles.length - 1].time, isCrypto);

    let prevKey: number | null = null;

    for (let i = candles.length - 1; i >= 0; i--) {
        const k = dayKey(candles[i].time, isCrypto);
        if (k < todayKey) {
            prevKey = k;
            break;
        }
    }

    if (prevKey === null) {
        return null;
    }

    let high = -Infinity;
    let low = Infinity;
    let close = NaN;

    for (const c of candles) {
        if (dayKey(c.time, isCrypto) === prevKey) {
            if (c.high > high) { high = c.high; }
            if (c.low < low) { low = c.low; }
            close = c.close;
        }
    }

    if (
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close)
    ) {
        return null;
    }

    const pivot = (high + low + close) / 3;
    const mid = (high + low) / 2;
    const top = 2 * pivot - mid;

    return {
        pivot,
        bc: Math.min(mid, top),
        tc: Math.max(mid, top),
        prevHigh: high,
        prevLow: low,
        prevClose: close
    };
}

//------------------------------------------------------
// CPR REJECTION
//------------------------------------------------------

function cprRejection(
    candles: readonly FilterCandle[],
    direction: number,
    cpr: CPRLevels,
    bufferPct: number
): string | null {

    const last = candles[candles.length - 1];
    const buffer = (last.close * bufferPct) / 100;
    const recent = candles.slice(-REJECTION_LOOKBACK);

    if (direction === 1 && last.close < cpr.bc) {
        const rejected = recent.some(
            c => c.high >= cpr.bc - buffer && c.close < cpr.bc
        );
        if (rejected) {
            return `CPR REJECTION: price rejected below CPR (BC ${cpr.bc.toFixed(2)}) - long blocked`;
        }
    }

    if (direction === -1 && last.close > cpr.tc) {
        const rejected = recent.some(
            c => c.low <= cpr.tc + buffer && c.close > cpr.tc
        );
        if (rejected) {
            return `CPR REJECTION: price rejected above CPR (TC ${cpr.tc.toFixed(2)}) - short blocked`;
        }
    }

    return null;
}

//------------------------------------------------------
// AMD PROTECTION (block entries into a fresh liquidity sweep)
//------------------------------------------------------

function amdManipulation(
    candles: readonly FilterCandle[],
    direction: number
): string | null {

    if (candles.length < AMD_SWING_LOOKBACK + AMD_SWEEP_LOOKBACK + 1) {
        return null;
    }

    const recent = candles.slice(-AMD_SWEEP_LOOKBACK);

    const prior = candles.slice(
        -(AMD_SWING_LOOKBACK + AMD_SWEEP_LOOKBACK),
        -AMD_SWEEP_LOOKBACK
    );

    const swingHigh = Math.max(...prior.map(c => c.high));
    const swingLow = Math.min(...prior.map(c => c.low));

    if (
        direction === 1 &&
        recent.some(c => c.high > swingHigh && c.close < swingHigh)
    ) {
        return "AMD PROTECTION: buy-side liquidity swept (manipulation up) - long blocked";
    }

    if (
        direction === -1 &&
        recent.some(c => c.low < swingLow && c.close > swingLow)
    ) {
        return "AMD PROTECTION: sell-side liquidity swept (manipulation down) - short blocked";
    }

    return null;
}

//------------------------------------------------------
// PUBLIC ENTRY POINT
//------------------------------------------------------

export function evaluateEntryFilters(
    input: EntryFilterInput
): EntryFilterResult {

    const reasons: string[] = [];
    let cpr: CPRLevels | null = null;

    const candles = input.candles;

    if (
        !candles ||
        candles.length === 0 ||
        (input.direction !== 1 && input.direction !== -1)
    ) {
        return { blocked: false, reasons, cpr };
    }

    if (input.enableCPR) {
        cpr = computeCPR(candles, input.isCrypto);
        if (cpr) {
            const r = cprRejection(
                candles,
                input.direction,
                cpr,
                input.cprBuffer
            );
            if (r) { reasons.push(r); }
        }
    }

    if (input.enableAMD) {
        const r = amdManipulation(candles, input.direction);
        if (r) { reasons.push(r); }
    }

    return { blocked: reasons.length > 0, reasons, cpr };
}