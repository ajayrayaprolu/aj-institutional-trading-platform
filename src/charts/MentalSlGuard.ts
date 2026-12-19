//===============================
// src/charts/MentalSlGuard.ts
//===============================
// AJ_MENTAL_SL_GUARD_V1
//
// Mental SL = no SL order is placed or dragged. The indicator's SL level is
// WATCHED on CLOSED candles of the chart timeframe:
//   1st close beyond the level   -> danger bell + warning banner
//   2nd consecutive close beyond -> forced exit + danger bell
//   a close back inside          -> warning cleared, logged as "recovered"
// A wick through the level alone never counts.
//
// Pure logic plus small localStorage helpers. No React, no network.
//===============================

export type SlExecutionMode = "positional" | "mental";

// Number of consecutive closes beyond the SL level that trigger the forced exit.
export const MENTAL_SL_REQUIRED_CLOSES = 2;

// Phase 1 safety: the forced exit is sent automatically for PAPER positions only.
// For LIVE (quick) positions the guard rings the bell and shows an EXIT NOW button.
// Change to true only after the guard has been proven in Paper.
export const MENTAL_SL_AUTO_EXIT_LIVE = false;

export type MentalSlPhase = "watching" | "warned" | "exit_due" | "exiting" | "exited" | "exit_failed";
export type MentalSlEvent = "locked" | "warning" | "recovered" | "exit";

export interface MentalSlState {
    positionKey: string;
    side: 1 | -1;
    level: number;
    closesBeyond: number;
    lastEvaluatedTime: number;
    phase: MentalSlPhase;
    trapsAvoided: number;
}

export interface MentalSlInput {
    state: MentalSlState | null;
    positionKey: string;
    netQuantity: number;
    averagePrice: number;
    indicatorStop: number;
    trailingStop: number;
    candles: ReadonlyArray<{ time: unknown; close: unknown }>;
    requiredCloses: number;
    autoExit: boolean;
}

export interface MentalSlResult {
    state: MentalSlState | null;
    events: MentalSlEvent[];
    eventClose: number;
}

function toEpoch(value: unknown): number {
    if (typeof value === "number") return value;
    if (typeof value === "string") {
        const numeric = Number(value);
        if (Number.isFinite(numeric)) return numeric;
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed / 1000 : Number.NaN;
    }
    return Number.NaN;
}

function isLevel(value: number): boolean {
    return Number.isFinite(value) && value > 0;
}

export function evaluateMentalSl(input: MentalSlInput): MentalSlResult {
    const events: MentalSlEvent[] = [];
    const candles = input.candles;
    const count = candles.length;
    const side: 1 | -1 = input.netQuantity > 0 ? 1 : -1;
    let eventClose = Number.NaN;

    let state: MentalSlState | null =
        input.state && input.state.positionKey === input.positionKey ? { ...input.state } : null;

    // Lock the watch level once per position, from the indicator SL, only if it
    // sits on the correct side of the entry price.
    if (!state) {
        const stop = input.indicatorStop;
        const entry = input.averagePrice;
        const usable = isLevel(stop) && isLevel(entry) && (side === 1 ? stop < entry : stop > entry);
        const lastCandle = candles[count - 1];
        if (!usable || !lastCandle) return { state: null, events, eventClose };
        const prevCandle = count >= 2 ? candles[count - 2] : undefined;
        const anchor = prevCandle ? toEpoch(prevCandle.time) : toEpoch(lastCandle.time) - 1;
        if (!Number.isFinite(anchor)) return { state: null, events, eventClose };
        state = {
            positionKey: input.positionKey,
            side,
            level: stop,
            closesBeyond: 0,
            lastEvaluatedTime: anchor,
            phase: "watching",
            trapsAvoided: 0,
        };
        events.push("locked");
    }

    // An exit decision is final for this position.
    if (state.phase === "exit_due" || state.phase === "exiting" || state.phase === "exited" || state.phase === "exit_failed") {
        return { state, events, eventClose };
    }

    // Optional trailing: the watch level may only move in the trade's favour.
    if (isLevel(input.trailingStop)) {
        state.level = state.side === 1
            ? Math.max(state.level, input.trailingStop)
            : Math.min(state.level, input.trailingStop);
    }

    // The last candle is still forming; only candles before it are closed.
    const closedEnd = count - 2;
    let start = closedEnd;
    while (start >= 0 && toEpoch(candles[start]?.time) > state.lastEvaluatedTime) start--;

    for (let i = start + 1; i <= closedEnd; i++) {
        const candle = candles[i];
        if (!candle) continue;
        const time = toEpoch(candle.time);
        const close = Number(candle.close);
        if (!Number.isFinite(time) || !Number.isFinite(close)) continue;

        eventClose = close;
        state.lastEvaluatedTime = time;
        const beyond = state.side === 1 ? close < state.level : close > state.level;

        if (beyond) {
            state.closesBeyond += 1;
            if (state.closesBeyond >= input.requiredCloses) {
                state.phase = input.autoExit ? "exiting" : "exit_due";
                events.push("exit");
                break;
            }
            if (state.closesBeyond === 1) {
                state.phase = "warned";
                events.push("warning");
            }
        } else if (state.closesBeyond > 0) {
            state.closesBeyond = 0;
            state.trapsAvoided += 1;
            state.phase = "watching";
            events.push("recovered");
        }
    }

    return { state, events, eventClose };
}

//-------------------------------
// View model for the banner
//-------------------------------
export type MentalSlViewPhase = "waiting" | MentalSlPhase;

export interface MentalSlView {
    phase: MentalSlViewPhase;
    level: number;
    closesBeyond: number;
    text: string;
}

export function buildMentalSlView(state: MentalSlState | null, required: number): MentalSlView {
    if (!state) {
        return { phase: "waiting", level: 0, closesBeyond: 0, text: "MENTAL SL: waiting for an indicator SL on the correct side of entry" };
    }
    const level = state.level.toFixed(2);
    const base = { phase: state.phase, level: state.level, closesBeyond: state.closesBeyond };
    switch (state.phase) {
        case "watching":
            return { ...base, text: `MENTAL SL ${level} - watching closes${state.trapsAvoided > 0 ? ` | wick traps avoided: ${state.trapsAvoided}` : ""}` };
        case "warned":
            return { ...base, text: `DANGER - candle closed beyond your SL ${level} (${state.closesBeyond} of ${required}). Check your SL placement. ${Math.max(1, required - state.closesBeyond)} more close(s) beyond = forced exit.` };
        case "exit_due":
            return { ...base, text: `SL HIT - ${required} closes beyond ${level}. Auto-exit is OFF for live positions: EXIT NOW.` };
        case "exiting":
            return { ...base, text: `SL HIT - ${required} closes beyond ${level}. Exiting position...` };
        case "exited":
            return { ...base, text: `SL HIT (Mental) at ${level} - exit submitted. Confirm in Positions & Orders.` };
        default:
            return { ...base, text: "AUTO-EXIT FAILED - EXIT THIS POSITION MANUALLY NOW." };
    }
}

//-------------------------------
// Persistence (survives refresh) and event log (for reviewing the rule later)
//-------------------------------
const STATE_PREFIX = "aj-mental-sl-guard:v1:";
const LOG_KEY = "aj-mental-sl-log:v1";

export function loadMentalSlState(positionKey: string): MentalSlState | null {
    try {
        const raw = window.localStorage.getItem(STATE_PREFIX + positionKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, unknown> | null;
        if (!parsed || parsed.positionKey !== positionKey) return null;
        const level = Number(parsed.level);
        const lastEvaluatedTime = Number(parsed.lastEvaluatedTime);
        if (!(level > 0) || !Number.isFinite(lastEvaluatedTime)) return null;
        const phases: MentalSlPhase[] = ["watching", "warned", "exit_due", "exiting", "exited", "exit_failed"];
        const storedPhase = phases.find((phase) => phase === parsed.phase) ?? "watching";
        return {
            positionKey,
            side: parsed.side === -1 ? -1 : 1,
            level,
            closesBeyond: Math.max(0, Math.trunc(Number(parsed.closesBeyond) || 0)),
            lastEvaluatedTime,
            // An exit that was in flight when the page closed has an unknown outcome.
            phase: storedPhase === "exiting" ? "exit_failed" : storedPhase,
            trapsAvoided: Math.max(0, Math.trunc(Number(parsed.trapsAvoided) || 0)),
        };
    } catch {
        return null;
    }
}

export function saveMentalSlState(state: MentalSlState): void {
    try {
        window.localStorage.setItem(STATE_PREFIX + state.positionKey, JSON.stringify(state));
    } catch {
        // storage unavailable: the guard still works for this session
    }
}

export function clearMentalSlState(positionKey: string): void {
    try {
        window.localStorage.removeItem(STATE_PREFIX + positionKey);
    } catch {
        // ignore
    }
}

export interface MentalSlLogEntry {
    t: number;
    positionKey: string;
    symbol: string;
    mode: string;
    event: string;
    level: number;
    close: number;
}

export function logMentalSlEvent(entry: MentalSlLogEntry): void {
    try {
        const raw = window.localStorage.getItem(LOG_KEY);
        const list: unknown = raw ? JSON.parse(raw) : [];
        const next = (Array.isArray(list) ? list : []).concat(entry).slice(-300);
        window.localStorage.setItem(LOG_KEY, JSON.stringify(next));
    } catch {
        // ignore
    }
}

//-------------------------------
// Danger bell (alarm siren, louder and longer than the price-alert beep)
//-------------------------------
export function playDangerBell(kind: "warning" | "exit"): void {
    try {
        const AudioContextConstructor =
            window.AudioContext ??
            (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioContextConstructor) return;
        const ctx = new AudioContextConstructor();
        if (ctx.state === "suspended") void ctx.resume();
        const ringPulses = kind === "exit" ? 8 : 4;
        const rings = 2;
        const gapPulses = 3;
        const pulses = ringPulses * rings + gapPulses * (rings - 1);
        const step = 0.28;
        for (let i = 0; i < pulses; i++) {
            if (i % (ringPulses + gapPulses) >= ringPulses) continue;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "square";
            osc.frequency.value = i % 2 === 0 ? 988 : 740;
            gain.gain.value = 0.18;
            osc.connect(gain);
            gain.connect(ctx.destination);
            const startAt = ctx.currentTime + i * step;
            osc.start(startAt);
            osc.stop(startAt + step * 0.85);
        }
        window.setTimeout(() => { void ctx.close(); }, (pulses * step + 0.5) * 1000);
    } catch {
        // audio blocked or unavailable: the banner still shows the alert
    }
}