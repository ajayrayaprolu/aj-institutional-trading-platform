//======================================================
// server/oiProfile/oiProfileRoute.js   (OI-PROFILE-ROUTE-V2)
//
// GET /api/:broker/options/oi-profile?underlying=NIFTY&strikes=40&spot=25600
//
// One route for all brokers. For each request it:
//   1. takes the chart's OWN broker from the URL and tries it first,
//   2. resolves THIS user's session scope for that broker (resolveScope),
//   3. if that broker has no OI source (AliceBlue), or its login/API fails, and
//      allowFallback is true, tries the same user's OTHER connected brokers in
//      fallbackOrder. Open interest is exchange data, so the numbers are the same.
//
// A user's own sessions are the only ones ever used: resolveScope(req, broker) is the
// app's per-user resolver, and it throws for a broker the user has not connected.
// The reply says which broker supplied the data (oiSource / usedFallback).
//======================================================

const KNOWN_BROKERS = ["fyers", "indstocks", "zerodha", "aliceblue"];
const LABEL = { fyers: "Fyers", indstocks: "IndStocks", zerodha: "Zerodha", aliceblue: "AliceBlue" };
const DEFAULT_FALLBACK_ORDER = ["fyers", "zerodha", "indstocks", "aliceblue"];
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

export function createOiProfileHandler({
    resolveScope,
    providers,
    allowFallback = true,
    fallbackOrder = DEFAULT_FALLBACK_ORDER
}) {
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

            const attempts = [];
            const candidates = [];
            if (providers[broker]) {
                candidates.push(broker);
            } else {
                attempts.push({ broker, reason: "NO_OI_API", status: 501, message: "no open-interest source in this app yet" });
            }
            if (allowFallback) {
                for (const other of fallbackOrder) {
                    if (other !== broker && providers[other] && !candidates.includes(other)) candidates.push(other);
                }
            }

            for (const candidate of candidates) {
                let scope;
                try {
                    scope = await resolveScope(req, candidate);
                } catch {
                    attempts.push({ broker: candidate, reason: "NOT_CONNECTED", status: 424, message: "not connected for this account" });
                    continue;
                }
                try {
                    const profile = await providers[candidate](
                        { underlying, strikeCount: req.query?.strikes, spot },
                        scope
                    );
                    return res.json({
                        success: true,
                        broker,
                        oiSource: candidate,
                        usedFallback: candidate !== broker,
                        ...profile
                    });
                } catch (error) {
                    const failure = describeFailure(candidate, error);
                    attempts.push(failure);
                    if (!QUIET_REASONS.has(failure.reason)) {
                        console.warn(`[OI PROFILE ${candidate.toUpperCase()}] failed`, { reason: failure.reason, message: failure.message });
                    }
                }
            }

            const real = attempts.find(a => a.reason !== "NO_OI_API" && a.reason !== "NOT_CONNECTED");
            const status = real?.status ?? (attempts.some(a => a.reason === "NO_OI_API") ? 501 : 503);
            return res.status(status).json({
                success: false,
                broker,
                reason: "OI_UNAVAILABLE",
                attempts: attempts.map(a => ({ broker: a.broker, reason: a.reason, message: a.message })),
                error: shorten(
                    "No OI source available. " +
                    attempts.map(a => `${LABEL[a.broker] ?? a.broker}: ${a.message}`).join(" | "),
                    400
                )
            });
        } catch (error) {
            console.error(`[OI PROFILE ${broker.toUpperCase()}] unexpected failure`, { message: error?.message });
            return res.status(500).json({ success: false, reason: "UNKNOWN", error: shorten(error?.message ?? "OI profile failed.") });
        }
    };
}
