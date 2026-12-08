//======================================================
// server/oiProfile/oiCheck.js   (OI-PROFILE-CHECK-V1)
//
// GET /api/oi-profile/check?underlying=NIFTY            (log in to the app first, then open this URL)
//     optional:  &strikes=10   &spot=26000   &format=json
//
// Asks Fyers, Zerodha, IndStocks and AliceBlue for open interest, each with the SAME logged-in
// user's OWN session for that broker (the same providers and the same scope rules as the chart's
// /api/<broker>/options/oi-profile route), and prints one table:
//   result, time, expiry, strikes returned, total call / put OI, whether OI change is available,
//   and a cross-check of the strike nearest the money across the brokers that answered
//   (it is exchange data, so every broker should show about the same number).
//
// Read-only. Shows only open-interest numbers and short error texts; no tokens or session data.
//======================================================

const ALL_BROKERS = ["fyers", "zerodha", "indstocks", "aliceblue", "dhan"];
const LABEL = { fyers: "Fyers", zerodha: "Zerodha", indstocks: "IndStocks", aliceblue: "AliceBlue", dhan: "Dhan" };
const DEFAULT_TIMEOUT_MS = 25_000;

function short(text, max = 150) {
    const s = String(text ?? "").replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(`no answer within ${Math.round(ms / 1000)} s`), { oiReason: "TIMEOUT" })), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function describeError(error) {
    const reason = error?.oiReason ?? error?.fyersReason ?? error?.code ?? "ERROR";
    return `${reason}: ${short(error?.message ?? "failed")}`;
}

function summarize(broker, profile, ms, spot) {
    const rows = Array.isArray(profile?.rows) ? profile.rows : [];
    let ceTotal = 0, peTotal = 0, ceChg = 0, peChg = 0, withOi = 0;
    for (const r of rows) {
        ceTotal += Number(r.ceOi) || 0; peTotal += Number(r.peOi) || 0;
        ceChg += Math.abs(Number(r.ceOiChg) || 0); peChg += Math.abs(Number(r.peOiChg) || 0);
        if ((Number(r.ceOi) || 0) > 0 || (Number(r.peOi) || 0) > 0) withOi++;
    }
    const reference = Number(profile?.spot) > 0 ? Number(profile.spot) : spot;
    let atm = null;
    for (const r of rows) {
        if (!atm || Math.abs(r.strike - reference) < Math.abs(atm.strike - reference)) atm = r;
    }
    const ok = rows.length > 0 && ceTotal + peTotal > 0;
    return {
        broker, ok, ms,
        expiry: profile?.expiry ?? "",
        spot: Number(profile?.spot) > 0 ? Number(profile.spot) : null,
        strikes: rows.length,
        strikesWithOi: withOi,
        totalCeOi: ceTotal,
        totalPeOi: peTotal,
        oiChangeAvailable: ceChg + peChg > 0,
        rows,
        error: ok ? "" : (rows.length ? "rows came back but every OI value is 0" : "no rows returned")
    };
}

export function createOiCheckHandler({ resolveScope, providers, brokers = ALL_BROKERS, timeoutMs = DEFAULT_TIMEOUT_MS }) {
    async function runBroker(broker, req, params) {
        const started = Date.now();
        const provider = providers[broker];
        if (!provider) return { broker, ok: false, ms: 0, error: "no OI provider registered on the server" };
        let scope;
        try {
            scope = await resolveScope(req, broker);
        } catch (error) {
            return { broker, ok: false, ms: Date.now() - started, error: "not connected for this account" + (error?.message ? ` (${short(error.message, 80)})` : "") };
        }
        try {
            const profile = await withTimeout(Promise.resolve(provider(params, scope)), timeoutMs);
            return summarize(broker, profile, Date.now() - started, params.spot);
        } catch (error) {
            return { broker, ok: false, ms: Date.now() - started, error: describeError(error) };
        }
    }

    return async function oiCheckHandler(req, res) {
        try {
            const underlying = String(req.query?.underlying ?? "NIFTY").trim() || "NIFTY";
            const strikes = Math.min(Math.max(parseInt(req.query?.strikes ?? "10", 10) || 10, 1), 40);
            const spotQuery = Number(req.query?.spot);
            let spot = Number.isFinite(spotQuery) && spotQuery > 0 ? spotQuery : undefined;
            const format = String(req.query?.format ?? "text").toLowerCase();
            const wanted = brokers.filter(b => ALL_BROKERS.includes(b));

            const results = {};
            // Fyers and Zerodha can find the index price themselves; IndStocks and AliceBlue need it
            const needsSpot = new Set(["indstocks", "aliceblue"]);
            const firstWave = spot ? wanted : wanted.filter(b => !needsSpot.has(b));
            const wave1 = await Promise.all(firstWave.map(b => runBroker(b, req, { underlying, strikeCount: strikes, spot })));
            for (const r of wave1) results[r.broker] = r;
            if (!spot) {
                spot = wave1.find(r => r.ok && r.spot)?.spot;
                const secondWave = wanted.filter(b => !(b in results));
                if (!spot) {
                    for (const b of secondWave) {
                        results[b] = { broker: b, ok: false, ms: 0, error: "needs the index price, and neither Fyers nor Zerodha could supply it. Add &spot=<index price> to the URL." };
                    }
                } else {
                    const wave2 = await Promise.all(secondWave.map(b => runBroker(b, req, { underlying, strikeCount: strikes, spot })));
                    for (const r of wave2) results[r.broker] = r;
                }
            }
            const ordered = wanted.map(b => results[b]);

            // cross-check: the strike nearest the money that every OK broker returned
            const okBrokers = ordered.filter(r => r.ok);
            let cross = null;
            if (okBrokers.length >= 2) {
                let common = null;
                for (const r of okBrokers) {
                    const set = new Set(r.rows.filter(x => (x.ceOi || 0) + (x.peOi || 0) > 0).map(x => x.strike));
                    common = common ? new Set([...common].filter(s => set.has(s))) : set;
                }
                if (common && common.size) {
                    const strike = [...common].sort((a, b) => Math.abs(a - (spot ?? 0)) - Math.abs(b - (spot ?? 0)))[0];
                    const values = okBrokers.map(r => {
                        const row = r.rows.find(x => x.strike === strike);
                        return { broker: r.broker, ceOi: row.ceOi, peOi: row.peOi };
                    });
                    const spread = key => {
                        const xs = values.map(v => v[key]).filter(v => v > 0);
                        return xs.length > 1 ? (Math.max(...xs) - Math.min(...xs)) / Math.max(...xs) : 0;
                    };
                    const ceSpread = spread("ceOi"), peSpread = spread("peOi");
                    const worst = Math.max(ceSpread, peSpread);
                    cross = {
                        strike, values, ceSpread, peSpread,
                        verdict: worst <= 0.02 ? "MATCH" : worst <= 0.10 ? "CLOSE" : "DIFFERENT"
                    };
                } else {
                    cross = { strike: null, values: [], verdict: "NO COMMON STRIKE" };
                }
            }

            const summary = {
                checkedAt: new Date().toISOString(),
                underlying, strikesEachSide: strikes, spot: spot ?? null,
                okCount: okBrokers.length, total: ordered.length,
                verdict: okBrokers.length === ordered.length ? "ALL BROKERS RETURNED OI" : `${okBrokers.length} of ${ordered.length} brokers returned OI`,
                brokers: ordered.map(({ rows, ...rest }) => rest),
                crossCheck: cross
            };

            if (format === "json") return res.json({ success: true, ...summary, rowsByBroker: Object.fromEntries(ordered.filter(r => r.rows).map(r => [r.broker, r.rows])) });

            const n = v => (Number(v) || 0).toLocaleString("en-IN");
            const lines = [];
            lines.push(`OI PROFILE CHECK   ${underlying}   index ${spot ? spot : "unknown"}   ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST`);
            lines.push("");
            lines.push("broker      result  ms      expiry       strikes  total CE OI    total PE OI    OI change");
            lines.push("----------  ------  ------  -----------  -------  -------------  -------------  ---------");
            for (const r of ordered) {
                lines.push([
                    LABEL[r.broker].padEnd(10), (r.ok ? "OK" : "FAIL").padEnd(6), String(r.ms ?? 0).padEnd(6),
                    String(r.expiry || "-").padEnd(11), String(r.strikes ?? "-").padEnd(7),
                    (r.ok ? n(r.totalCeOi) : "-").padEnd(13), (r.ok ? n(r.totalPeOi) : "-").padEnd(13),
                    r.ok ? (r.oiChangeAvailable ? "yes" : "no (0)") : "-"
                ].join("  "));
                if (!r.ok) lines.push(`            -> ${r.error}`);
            }
            lines.push("");
            if (cross && cross.strike) {
                lines.push(`Cross-check at strike ${cross.strike} (nearest the money that every OK broker returned):`);
                for (const v of cross.values) lines.push(`  ${LABEL[v.broker].padEnd(10)}  CE ${n(v.ceOi).padStart(12)}   PE ${n(v.peOi).padStart(12)}`);
                lines.push(`  spread: CE ${(cross.ceSpread * 100).toFixed(1)}%   PE ${(cross.peSpread * 100).toFixed(1)}%   -> ${cross.verdict}` +
                    (cross.verdict === "DIFFERENT" ? "  (brokers disagree by more than 10%: one of them is wrong)" : ""));
            } else if (cross) {
                lines.push(`Cross-check: ${cross.verdict}`);
            } else {
                lines.push("Cross-check: needs at least two brokers that returned OI.");
            }
            lines.push("");
            lines.push(`VERDICT: ${summary.verdict}`);
            res.type("text/plain; charset=utf-8").send(lines.join("\n") + "\n");
        } catch (error) {
            console.error("[OI CHECK] unexpected failure", { message: error?.message });
            res.status(500).type("text/plain").send("OI check failed: " + short(error?.message));
        }
    };
}
