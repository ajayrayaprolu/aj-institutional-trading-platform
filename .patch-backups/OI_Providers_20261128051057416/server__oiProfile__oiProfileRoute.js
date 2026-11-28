//======================================================
// server/oiProfile/oiProfileRoute.js
//
// GET /api/:broker/options/oi-profile?underlying=NIFTY&strikes=40
//
// One route for all brokers. For each request it:
//   1. takes the broker from the URL (the chart's OWN broker),
//   2. resolves THIS user's session scope for THAT broker (resolveScope),
//   3. calls only that broker's provider.
// There is no cross-broker fallback: a user without a Fyers login never reads OI
// through Fyers, and one user never uses another user's session.
// A broker without a provider answers 501 with a plain message.
//
// The global /api/<broker>/* middleware in server/index.js (broker access check)
// still runs before this handler, because the path starts with /api/<broker>/.
//======================================================

export function createOiProfileHandler({ resolveScope, providers }) {
    return async function oiProfileHandler(req, res) {
        const broker = String(req.params?.broker ?? "").trim().toLowerCase();
        try {
            const underlying = String(req.query?.underlying ?? "").trim();
            if (!underlying) {
                return res.status(400).json({ success: false, error: "underlying is required." });
            }

            const provider = providers[broker];
            if (!provider) {
                return res.status(501).json({
                    success: false,
                    reason: "NOT_IMPLEMENTED",
                    error: `OI feed for ${broker || "this broker"} is not implemented on the server yet.`
                });
            }

            const scope = await resolveScope(req, broker);
            const profile = await provider({ underlying, strikeCount: req.query?.strikes }, scope);
            return res.json({ success: true, broker, ...profile });
        } catch (error) {
            const byReason = { SESSION_EXPIRED: 401, REQUEST_REJECTED: 422, UNSUPPORTED_UNDERLYING: 400 };
            const status = Number(error?.httpStatus) || byReason[error?.fyersReason] || error?.response?.status || 500;
            if (error?.fyersReason !== "SESSION_EXPIRED") {
                console.error(`[OI PROFILE ${broker.toUpperCase()}] FAILED`, {
                    reason: error?.fyersReason ?? error?.code,
                    message: error?.message
                });
            }
            return res.status(status).json({
                success: false,
                reason: error?.fyersReason ?? error?.code ?? "UNKNOWN",
                error: error?.message ?? "OI profile failed."
            });
        }
    };
}
