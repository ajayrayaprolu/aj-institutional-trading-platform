//======================================================
// server/oiProfile/oiProfileRoute.js   (OI-PROFILE-ROUTE-V3)
//
// GET /api/:broker/options/oi-profile?underlying=NIFTY&strikes=40&spot=25600
//
// One route for all brokers. For each request it:
//   1. takes the chart's broker from the URL,
//   2. resolves THIS user's session scope for that broker (resolveScope),
//   3. calls that broker's own provider with that scope.
//
// A chart shows only the broker it is set to. There is no cross-broker fallback:
// a user who has not connected the chart's broker, or whose broker has no OI
// source (AliceBlue), gets an error, never another broker's data.
//======================================================

const KNOWN_BROKERS = ["fyers", "indstocks", "zerodha", "aliceblue", "dhan"];
const LABEL = { fyers: "Fyers", indstocks: "IndStocks", zerodha: "Zerodha", aliceblue: "AliceBlue", dhan: "Dhan" };
const STATUS_BY_REASON = {
    SESSION_EXPIRED: 401, SCOPE_REQUIRED: 401, REQUEST_REJECTED: 422, UNSUPPORTED_UNDERLYING: 400,
    SPOT_REQUIRED: 400, RATE_LIMITED: 429, UNSUPPORTED_SEGMENT: 501, NO_CONTRACTS: 503
};
// reasons that are "this broker simply cannot serve this" rather than a fault worth logging
const QUIET_REASONS = new Set(["NO_OI_API", "NOT_CONNECTED", "SESSION_EXPIRED", "UNSUPPORTED_UNDERLYING", "UNSUPPORTED_SEGMENT"]);

function shorten(text, max = 160) {
    const s = String(text ?? "").replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function describeFailure(broker, error) {
    const reason = error?.oiReason ?? error?.fyersReason ?? error?.code ?? "FAILED";
    const status = Number(error?.httpStatus) || STATUS_BY_REASON[reason] || Number(error?.response?.status) || 502;
    const message = reason === "SESSION_EXPIRED" ? "login expired - log in again" : shorten(error?.message ?? "failed");
    return { broker, reason, status, message };
}

export function createOiProfileHandler({ resolveScope, providers }) {
    return async function oiProfileHandler(req, res) {
        const broker = String(req.params?.broker ?? "").trim().toLowerCase();
        try {
            if (!KNOWN_BROKERS.includes(broker)) {
                return res.status(400).json({ success: false, reason: "UNKNOWN_BROKER", error: `Unknown broker "${broker}".` });
            }
            const underlying = String(req.query?.underlying ?? "").trim();
            if (!underlying) {
                return res.status(400).json({ success: false, error: "underlying is required." });
            }
            const spotNumber = Number(req.query?.spot);
            const spot = Number.isFinite(spotNumber) && spotNumber > 0 ? spotNumber : undefined;

            const provider = providers[broker];
            if (!provider) {
                return res.status(501).json({
                    success: false,
                    broker,
                    reason: "OI_UNAVAILABLE",
                    attempts: [{ broker, reason: "NO_OI_API", message: "no open-interest source in this app yet" }],
                    error: `No OI source available. ${LABEL[broker]}: no open-interest source in this app yet`
                });
            }

            let scope;
            try {
                scope = await resolveScope(req, broker);
            } catch {
                return res.status(424).json({
                    success: false,
                    broker,
                    reason: "OI_UNAVAILABLE",
                    attempts: [{ broker, reason: "NOT_CONNECTED", message: "not connected for this account" }],
                    error: `No OI source available. ${LABEL[broker]}: not connected for this account`
                });
            }

            try {
                const profile = await provider({ underlying, strikeCount: req.query?.strikes, spot }, scope);
                return res.json({
                    success: true,
                    broker,
                    oiSource: broker,
                    usedFallback: false,
                    ...profile
                });
            } catch (error) {
                const failure = describeFailure(broker, error);
                if (!QUIET_REASONS.has(failure.reason)) {
                    console.warn(`[OI PROFILE ${broker.toUpperCase()}] failed`, { reason: failure.reason, message: failure.message });
                }
                return res.status(failure.status).json({
                    success: false,
                    broker,
                    reason: "OI_UNAVAILABLE",
                    attempts: [{ broker, reason: failure.reason, message: failure.message }],
                    error: shorten(`No OI source available. ${LABEL[broker]}: ${failure.message}`, 400)
                });
            }
        } catch (error) {
            console.error(`[OI PROFILE ${broker.toUpperCase()}] unexpected failure`, { message: error?.message });
            return res.status(500).json({ success: false, reason: "UNKNOWN", error: shorten(error?.message ?? "OI profile failed.") });
        }
    };
}
