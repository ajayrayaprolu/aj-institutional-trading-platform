//======================================================
// server/oiProfile/aliceblueOi.js   (OI-PROFILE-PROVIDER-ALICEBLUE-V1)
//
// AliceBlue open interest per strike for the OI Profile indicator.
//
// AliceBlue's REST API has no open-interest call that this app can use, but its market-data
// WebSocket (Noren protocol) sends `oi` in the touchline of every option contract. This provider
// reads it from the connection the app ALREADY keeps for that user:
//
//   1. subscribes the option contracts around the money with FeedManager.subscribeProvider()
//      (reference-counted, so it never cancels a subscription a chart is using),
//   2. listens with FeedManager.onTick() for the AliceBlue ticks of THAT user's scope only, and
//      reads `oi` (and `poi`, previous OI, when AliceBlue sends it) from the raw message,
//   3. keeps the subscriptions while the chart keeps asking (every ~30 s), and releases them
//      after 90 s without a request.
//
// Nothing in websocket.js / AliceBlueFeed.js / FeedManager.js is changed. One socket per user:
// this never opens a second AliceBlue connection, so it cannot disturb the live feed.
//
// Limits: up to 20 strikes each side of the money (about 82 contracts), so the WebSocket is not
// flooded. OI change needs `poi`; if AliceBlue does not send it, OI change is 0.
//======================================================
import feedManager from "../feeds/FeedManager.js";
import { getAllAliceBlueSymbols, extractUnderlying } from "../aliceblue/symbolMaster.js";
import {
    reasonError, canonicalIndexUnderlying, istDateKey, dateKey,
    toNumber, clampStrikes, windowAroundSpot
} from "./common.js";

const SUPPORTED_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"];
const MAX_STRIKES_EACH_SIDE = 20;
const FIRST_DATA_WAIT_MS = 6000;
const POLL_MS = 100;
const ENOUGH_FRACTION = 0.9;
const IDLE_RELEASE_MS = 90_000;
const SWEEP_EVERY_MS = 30_000;
const RECENTER_STEPS = 8;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const defaultDeps = {
    feedManager,
    getAllAliceBlueSymbols,
    extractUnderlying,
    now: () => Date.now(),
    today: () => istDateKey(),
    sleep
};

//------------------------------------------------------
// state
//------------------------------------------------------
const watches = new Map();       // "scopeKey|ROOT" -> watch
const byScope = new Map();       // scopeKey -> Set(watch)
const creating = new Map();      // "scopeKey|ROOT" -> Promise<watch>
let removeTickListener = null;
let sweeper = null;
let loggedFirstTick = false;

const scopeKeyOf = scope => `${scope.tenantId}:${scope.userId}:${String(scope.accountKey || "primary").trim()}`;

//------------------------------------------------------
// tick listener (one for the whole process)
//------------------------------------------------------
function handleTick(tick) {
    if (!tick || String(tick.provider ?? tick.feedSource ?? "").toLowerCase() !== "aliceblue") return;
    const set = byScope.get(String(tick.scopeKey ?? ""));
    if (!set || !set.size) return;

    const raw = tick.raw && typeof tick.raw === "object" ? tick.raw : tick;
    const exchange = String(tick.exchange ?? raw.e ?? "").toUpperCase();
    const token = String(tick.token ?? raw.tk ?? "");
    if (!exchange || !token) return;
    const key = `${exchange}|${token}`;

    for (const watch of set) {
        const record = watch.records.get(key);
        if (!record) continue;
        if (!loggedFirstTick) {
            loggedFirstTick = true;
            // field NAMES plus the two OI values, once, so the first live run shows what AliceBlue really sends
            console.info("[OI PROFILE ALICEBLUE] first option tick: fields =",
                Object.keys(raw).filter(k => k !== "t").join(","), "| oi =", raw.oi, "| poi =", raw.poi);
        }
        if (raw.oi !== undefined && raw.oi !== null && raw.oi !== "") record.oi = toNumber(raw.oi);
        if (raw.poi !== undefined && raw.poi !== null && raw.poi !== "") record.poi = toNumber(raw.poi);
        record.at = Date.now();
    }
}

function ensureListener(deps) {
    if (!removeTickListener) removeTickListener = deps.feedManager.onTick(handleTick);
}

function ensureSweeper(deps) {
    if (sweeper) return;
    sweeper = setInterval(() => { sweepAliceBlueOiWatches(deps).catch(() => {}); }, SWEEP_EVERY_MS);
    if (typeof sweeper.unref === "function") sweeper.unref();
}

function stopIfIdle() {
    if (watches.size) return;
    if (removeTickListener) { removeTickListener(); removeTickListener = null; }
    if (sweeper) { clearInterval(sweeper); sweeper = null; }
}

//------------------------------------------------------
// release / sweep
//------------------------------------------------------
async function releaseWatch(watch, deps) {
    const key = `${watch.scopeKey}|${watch.root}`;
    if (watches.get(key) === watch) watches.delete(key);
    const set = byScope.get(watch.scopeKey);
    if (set) { set.delete(watch); if (!set.size) byScope.delete(watch.scopeKey); }
    stopIfIdle();
    for (const sub of watch.subs.splice(0)) {
        try {
            await deps.feedManager.unsubscribeProvider("aliceblue", sub.symbol, sub.subscriptionKey, { scope: watch.scope });
        } catch { /* the socket may already be closed */ }
    }
}

/** Releases watches nobody has asked about for 90 s. Called by a timer; exported for tests. */
export async function sweepAliceBlueOiWatches(deps = defaultDeps) {
    const now = deps.now();
    for (const watch of [...watches.values()]) {
        if (now - watch.lastUsed > IDLE_RELEASE_MS) await releaseWatch(watch, deps);
    }
}

/** Test helper: drop everything without touching the feed. */
export function resetAliceBlueOiForTests() {
    watches.clear(); byScope.clear(); creating.clear();
    if (removeTickListener) { removeTickListener(); removeTickListener = null; }
    if (sweeper) { clearInterval(sweeper); sweeper = null; }
    loggedFirstTick = false;
}

//------------------------------------------------------
// create a watch: nearest expiry, strike window, subscriptions
//------------------------------------------------------
async function createWatch(scope, scopeKey, root, strikes, spotValue, deps) {
    const today = deps.today();
    const options = deps.getAllAliceBlueSymbols().filter(contract =>
        ["CE", "PE"].includes(String(contract.optionType ?? "").toUpperCase()) &&
        deps.extractUnderlying(contract) === root &&
        dateKey(contract.expiry) >= today
    );
    if (!options.length) {
        throw reasonError(`AliceBlue contract master has no ${root} option contracts.`, "NO_CONTRACTS", 503);
    }
    const expiry = options.map(contract => dateKey(contract.expiry)).sort()[0];
    const chain = options.filter(contract => dateKey(contract.expiry) === expiry);

    const allStrikes = [...new Set(chain.map(contract => Number(contract.strike)).filter(Number.isFinite))].sort((a, b) => a - b);
    const window = windowAroundSpot(allStrikes, spotValue, strikes);
    const wanted = new Set(window);
    const contracts = chain
        .filter(contract => wanted.has(Number(contract.strike)))
        .map(contract => ({
            strike: Number(contract.strike),
            type: String(contract.optionType).toUpperCase(),
            key: `${String(contract.exchange).toUpperCase()}|${contract.token}`
        }));

    let step = Infinity;
    for (let i = 1; i < window.length; i++) step = Math.min(step, window[i] - window[i - 1]);

    const watch = {
        scope: { ...scope, accountKey: String(scope.accountKey || "primary").trim() },
        scopeKey, root, expiry, strikes, window, contracts,
        step: Number.isFinite(step) ? step : 0,
        centerSpot: spotValue,
        records: new Map(contracts.map(c => [c.key, { oi: null, poi: null, at: 0 }])),
        subs: [],
        lastUsed: deps.now()
    };

    // register before subscribing so the very first ticks are not missed
    watches.set(`${scopeKey}|${root}`, watch);
    if (!byScope.has(scopeKey)) byScope.set(scopeKey, new Set());
    byScope.get(scopeKey).add(watch);
    ensureListener(deps);
    ensureSweeper(deps);

    let failures = 0;
    let firstError = null;
    for (let i = 0; i < contracts.length; i++) {
        try {
            const result = await deps.feedManager.subscribeProvider("aliceblue", contracts[i].key, { scope: watch.scope });
            watch.subs.push({ symbol: contracts[i].key, subscriptionKey: result?.subscriptionKey });
        } catch (error) {
            failures++;
            firstError = firstError ?? error;
            if (!watch.subs.length && failures >= 3) break;      // nothing is working: stop early
        }
        if (i % 20 === 19) await deps.sleep(50);                 // do not flood the socket
    }
    if (!watch.subs.length) {
        await releaseWatch(watch, deps);
        const text = String(firstError?.message ?? firstError ?? "");
        if (/login required|session|token|scope is required/i.test(text)) {
            throw reasonError("AliceBlue is not logged in for this account. Log in to AliceBlue again, then retry.", "SESSION_EXPIRED", 401);
        }
        if (/does not support subscriptions|not registered/i.test(text)) {
            throw reasonError("The AliceBlue market-data feed is not registered on the server.", "FEED_UNAVAILABLE", 503);
        }
        throw reasonError(`AliceBlue subscription failed: ${text.slice(0, 120) || "unknown error"}`, "REQUEST_FAILED", 502);
    }
    return watch;
}

//------------------------------------------------------
// wait for the first OI values, build the profile
//------------------------------------------------------
function counts(watch) {
    let have = 0;
    for (const record of watch.records.values()) if (record.oi !== null) have++;
    return { have, total: watch.records.size };
}

async function waitForFirstData(watch, deps) {
    const started = deps.now();
    for (;;) {
        const { have, total } = counts(watch);
        if (have / total >= ENOUGH_FRACTION) return;
        if (watch.hadData && have > 0) return;                  // already live: serve what we have
        if (deps.now() - started >= FIRST_DATA_WAIT_MS) return;
        await deps.sleep(POLL_MS);
    }
}

function buildProfile(watch, spotValue) {
    const { have, total } = counts(watch);
    if (have === 0) {
        throw reasonError(
            "AliceBlue sent no open-interest values for these option contracts (market closed, or the feed has no OI field). " +
            "Check the server log line '[OI PROFILE ALICEBLUE] first option tick'.",
            "NO_OI_DATA", 503
        );
    }
    watch.hadData = true;
    const byStrike = new Map(watch.window.map(strike => [strike, { strike, ceOi: 0, ceOiChg: 0, peOi: 0, peOiChg: 0 }]));
    let anyPrevious = false;
    for (const contract of watch.contracts) {
        const record = watch.records.get(contract.key);
        if (!record || record.oi === null) continue;
        const row = byStrike.get(contract.strike);
        const change = record.poi !== null ? record.oi - record.poi : 0;
        if (record.poi !== null) anyPrevious = true;
        if (contract.type === "CE") { row.ceOi = record.oi; row.ceOiChg = change; }
        else { row.peOi = record.oi; row.peOiChg = change; }
    }
    return {
        underlying: watch.root,
        expiry: watch.expiry,
        spot: spotValue,
        strikeCount: watch.strikes,
        oiChangeAvailable: anyPrevious,
        contractsWithOi: have,
        contractsTotal: total,
        rows: watch.window.map(strike => byStrike.get(strike))
    };
}

//------------------------------------------------------
// provider
//------------------------------------------------------
export async function getAliceBlueOiProfile({ underlying, strikeCount, spot }, scope, deps = defaultDeps) {
    const root = canonicalIndexUnderlying(underlying);
    if (!SUPPORTED_UNDERLYINGS.includes(root)) {
        throw reasonError(
            `AliceBlue OI supports ${SUPPORTED_UNDERLYINGS.join(", ")} only. Got "${underlying}".`,
            "UNSUPPORTED_UNDERLYING", 400
        );
    }
    if (!scope?.tenantId || !scope?.userId) {
        throw reasonError("Authenticated AliceBlue tenant/user scope is required.", "SCOPE_REQUIRED", 401);
    }
    const spotValue = Number(spot);
    if (!(spotValue > 0)) {
        throw reasonError("AliceBlue OI needs the chart's index price (spot), but none was sent.", "SPOT_REQUIRED", 400);
    }

    const strikes = Math.min(clampStrikes(strikeCount), MAX_STRIKES_EACH_SIDE);
    const scopeKey = scopeKeyOf(scope);
    const key = `${scopeKey}|${root}`;

    let watch = watches.get(key);
    // re-centre when the index has moved far enough that the subscribed window is no longer around it
    const recenterSteps = watch ? Math.min(RECENTER_STEPS, Math.max(1, Math.floor(watch.strikes / 2))) : RECENTER_STEPS;
    if (watch && (watch.strikes !== strikes || (watch.step > 0 && Math.abs(spotValue - watch.centerSpot) > watch.step * recenterSteps))) {
        await releaseWatch(watch, deps);       // the index moved far from the subscribed window: re-centre
        watch = null;
    }
    if (!watch) {
        let pending = creating.get(key);
        if (!pending) {
            pending = createWatch(scope, scopeKey, root, strikes, spotValue, deps).finally(() => creating.delete(key));
            creating.set(key, pending);
        }
        watch = await pending;
    }

    watch.lastUsed = deps.now();
    await waitForFirstData(watch, deps);
    return buildProfile(watch, spotValue);
}
