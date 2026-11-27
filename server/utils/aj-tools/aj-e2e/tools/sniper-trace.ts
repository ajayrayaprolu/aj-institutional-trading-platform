// File : server/utils/aj-tools/aj-e2e/tools/sniper-trace.ts
// tools/sniper-trace.ts   READ-ONLY end-to-end trace of the AJ-SPOT+SNIPER engine on REAL candles.
// Run from the project root (it imports your real src\indicators\AJSpotSniper code):
//   npx tsx scripts\aj-e2e\tools\sniper-trace.ts --file aj-sniper-data.json
//   npx tsx scripts\aj-e2e\tools\sniper-trace.ts --file aj-sniper-data.json --chart 73400CE --expect "14:51 248"
// Options:
//   --file    aj-sniper-data.json from the browser console:  ajSniperDump()
//   --chart   only charts whose symbol contains this text
//   --expect  "HH:MM price"  a trade SARMA took (IST time, entry price). Repeatable. Shows why OUR engine did / did not enter there.
//   --from/--to  "HH:MM"  IST window for the blocker table (default: whole latest day)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

type Row = { time: number; open: number; high: number; low: number; close: number; volume?: number };

const args = process.argv.slice(2);
const opt = (n: string): string | undefined => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
const optAll = (n: string): string[] => args.flatMap((a, i) => a === "--" + n ? [args[i + 1]] : []);

const file = opt("file") ?? "aj-sniper-data.json";
const chartFilter = (opt("chart") ?? "").toUpperCase();
const expects = optAll("expect");
const fromMin = opt("from") ? hm(opt("from") as string) : 0;
const toMin = opt("to") ? hm(opt("to") as string) : 24 * 60;

function hm(t: string): number { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); }
const ist = (ts: number): string => new Date((ts + 19800) * 1000).toISOString().replace("T", " ").slice(5, 16);
const istMin = (ts: number): number => { const d = new Date((ts + 19800) * 1000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const f2 = (n: number | null | undefined): string => n === null || n === undefined ? "-" : Number(n).toFixed(2);

async function main(): Promise<void> {

    const base = process.cwd();
    const imp = (p: string): Promise<any> => import(pathToFileURL(path.join(base, "src/indicators/AJSpotSniper", p)).href);
    const Host = await imp("AJSpotSniperHost.ts");
    const Engine = await imp("SniperEngine.ts");
    const Math_ = await imp("AJSpotSniperMath.ts");

    if (!fs.existsSync(file)) { console.error("File not found: " + file + "\nOpen the app, press F12, run  ajSniperDump()  and put the downloaded file here."); process.exit(1); }
    const dump = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, any>;
    const charts = Object.values(dump);
    console.log(`Loaded ${charts.length} chart(s): ${charts.map((x: any) => x.symbol).join(" | ")}\n`);

    for (const ch of charts) {

        if (!ch.isOptionChart) continue;
        if (chartFilter && !String(ch.symbol).toUpperCase().includes(chartFilter)) continue;

        const c: Row[] = Math_.normalizeCandles(ch.candles);
        const s = ch.settings;
        const spotRaw: Row[] | null = ch.spotCandles;
        const want = String(ch.optionType).toUpperCase() === "PE" ? "BEARISH" : "BULLISH";

        console.log("=".repeat(100));
        console.log(`${ch.symbol}   (${ch.optionType}, index ${ch.index}, ${ch.timeframe}, feed ${ch.datasource})`);
        console.log("=".repeat(100));

        // ---------------- 1. data sanity ----------------
        console.log("\n[1] DATA");
        if (c.length < 10) { console.log("  too few candles: " + c.length); continue; }
        const closes = c.map(k => k.close).sort((a, b) => a - b);
        const med = closes[Math.floor(closes.length / 2)];
        const ranges = c.map(k => k.high - k.low).sort((a, b) => a - b);
        const medR = ranges[Math.floor(ranges.length / 2)] || 1;
        console.log(`  bars ${c.length}   first ${ist(c[0].time)}   last ${ist(c[c.length - 1].time)}   last close ${f2(c[c.length - 1].close)}   median close ${f2(med)}`);
        let dup = 0, back = 0, gaps = 0;
        for (let i = 1; i < c.length; i++) {
            if (c[i].time === c[i - 1].time) dup++;
            if (c[i].time < c[i - 1].time) back++;
            if (c[i].time - c[i - 1].time > 3600 && Math_.istDay(c[i].time) === Math_.istDay(c[i - 1].time)) gaps++;
        }
        console.log(`  duplicate times ${dup}   out-of-order ${back}   intraday gaps >1h ${gaps}`);
        const odd = c.map((k, i) => ({ k, i })).filter(({ k }) => k.high > med * 3 || (k.high - k.low) > medR * 8 || k.low <= 0);
        console.log(`  suspicious bars (price >3x median, range >8x median, or low<=0): ${odd.length}`);
        odd.slice(0, 8).forEach(({ k, i }) => console.log(`     #${i} ${ist(k.time)}  O ${f2(k.open)} H ${f2(k.high)} L ${f2(k.low)} C ${f2(k.close)}`));
        console.log(`  spot candles: ${spotRaw ? spotRaw.length + " bars, last " + ist(Math_.normalizeCandles(spotRaw).slice(-1)[0].time) : "NONE (gate open)"}`);

        // ---------------- 2. engine variants ----------------
        const run = (over: Record<string, unknown>): any => Host.runAJSpotSniper({
            candles: ch.candles, spotCandles: spotRaw, index: ch.index, optionType: ch.optionType,
            isOptionChart: true, symbol: ch.symbol, settings: { ...s, ...over }
        });
        const A = run({});
        const B = run({ spotGate: false });

        const cap = String(ch.index).toUpperCase() === "SENSEX" ? s.sensexMaxSLCap : String(ch.index).toUpperCase() === "NIFTY" ? s.niftyMaxSLCap : s.otherMaxSLCap;
        console.log(`\n[2] SETTINGS the chart is really using`);
        console.log(`  spotGate ${s.spotGate}  spotTF ${s.spotTimeframe}  waitForTargetSL ${s.waitForTargetSL}  maxTrades/day ${s.maxTradesPerDay}  cooldown ${s.cooldownBars}  sweepLookback ${s.sweepLookback}  swingLen ${s.swingLen}`);
        console.log(`  session ${s.startHour}:${String(s.startMinute).padStart(2, "0")}-${s.endHour}:${String(s.endMinute).padStart(2, "0")}  SL cap ${cap}  minTarget ${s.minTargetPoints}  T2x ${s.t2Mult}  T3x ${s.t3Mult}  volFilter ${s.requireAboveAvgVolume}  vwapFilter ${s.requireAboveVWAP}`);
        console.log(`  gate now: ${A.spotDashboard?.gate ?? "-"}   mood: ${A.spotDashboard?.marketMood ?? "-"}`);

        const table = (label: string, R: any): void => {
            console.log(`\n  ${label}: ${R.sniper.trades.length} trade(s)`);
            for (const t of R.sniper.trades) {
                console.log(`   #${t.id} ${ist(t.time)} ${t.isReEntry ? "RE-ENTRY" : "ENTRY   "} @${f2(t.entry)}  SL ${f2(t.sl0)} (-${f2(t.entry - t.sl0)})  T1 +${f2(t.t1 - t.entry)} T2 +${f2(t.t2 - t.entry)} T3 +${f2(t.t3 - t.entry)}  ${t.status}${t.exitIdx !== null ? " exit " + ist(c[t.exitIdx].time) + " @" + f2(t.exit) : ""}  [${t.reason}${t.spotMood ? ", spot " + t.spotMood : ""}]`);
            }
            const p = R.runtimePanel;
            console.log(`   dashboard would show -> state ${p.engineState}  entry ${f2(p.entryPrice)}  SL ${f2(p.stopLoss)}  TP1 ${f2(p.tp1)}  (last close ${f2(c[c.length - 1].close)})`);
        };
        console.log("\n[3] TRADES");
        table("A) exactly as the app runs (your settings)", A);
        table("B) same, spot gate OFF", B);

        // ---------------- 4. per-bar blocker table ----------------
        const spotNorm: Row[] = spotRaw ? Math_.normalizeCandles(spotRaw) : [];
        const moodAt: string[] = [];
        if (A.spot) {
            let p = 0;
            for (let i = 0; i < c.length; i++) {
                while (p + 1 < spotNorm.length && spotNorm[p + 1].time <= c[i].time) p++;
                moodAt.push(spotNorm[p].time <= c[i].time ? A.spot.moodSeries[p] : "SIDEWAYS");
            }
        }
        const gateOn = (over: boolean) => over && A.spot !== null;
        const explain = (i: number, gateFlag: boolean): string => {
            const sub = c.slice(0, i + 1);
            const gate = (j: number): boolean => !gateOn(gateFlag) || moodAt[j] === want;
            const r = Engine.analyzeSniper(sub, ch.index, { ...s, spotGate: gateFlag }, gate);
            if (r.trades.some((t: any) => t.idx === i)) return "ENTRY TAKEN";
            const k = c[i], pk = c[i - 1];
            const open = r.trades.length ? r.trades[r.trades.length - 1] : null;
            if (open && open.exit === null && s.waitForTargetSL) return "A TRADE IS ALREADY OPEN (waitForTargetSL)";
            const m = istMin(k.time);
            if (m < s.startHour * 60 + s.startMinute || m > s.endHour * 60 + s.endMinute) return "OUTSIDE SESSION WINDOW";
            const day = Math_.istDay(k.time);
            if (r.trades.filter((t: any) => Math_.istDay(t.time) === day).length >= s.maxTradesPerDay) return "MAX TRADES/DAY reached";
            if (gateFlag && !gate(i)) return `SPOT GATE: spot ${moodAt[i]} (needs ${want})`;
            const roots = r.trades.filter((t: any) => !t.isReEntry);
            const lastSig = roots.length ? roots[roots.length - 1].idx : -1e9;
            if (i - lastSig < s.cooldownBars) return "COOLDOWN after last signal";
            const V = Math_.volumeSma(sub), VW = Math_.sessionVwap(sub), A_ = Math_.atrSeries(sub);
            if (s.requireAboveAvgVolume && !((k.volume ?? 0) > V[i])) return "VOLUME below average";
            if (s.requireAboveVWAP && !(k.close > VW[i])) return "CLOSE below VWAP";
            const sw = [...r.sweeps].reverse().find((q: any) => i - q.idx <= s.sweepLookback);
            if (!sw) return `NO LIQUIDITY SWEEP in last ${s.sweepLookback} bars`;
            const body = Math.abs(k.close - k.open), rng = k.high - k.low;
            if (!(k.close > k.open && k.close > pk.high && body >= 0.5 * rng)) return "NO BULLISH CONFIRM candle (green, close > prev high, body >= 50% of range)";
            const zone = [...r.demand].reverse().find((z: any) => z.end === null && z.start <= i && k.low <= z.top + 0.25 * A_[i] && k.close > z.bottom);
            if (!zone && sw.idx < i - 1) return "NO DEMAND ZONE TAP (and sweep is older than 1 bar)";
            return "ENTRY CONDITIONS MET (re-entry/other path)";
        };

        const lastDay = Math_.istDay(c[c.length - 1].time);
        const dayIdx = c.map((k, i) => i).filter(i => Math_.istDay(c[i].time) === lastDay && istMin(c[i].time) >= fromMin && istMin(c[i].time) <= toMin && i >= 6);
        console.log(`\n[4] WHICH RULE STOPS AN ENTRY - latest day, ${dayIdx.length} bars (first failing rule per bar)`);
        for (const [label, flag] of [["A) as the app runs", s.spotGate], ["B) spot gate OFF", false]] as [string, boolean][]) {
            const tally = new Map<string, number>();
            for (const i of dayIdx) { const w = explain(i, flag); tally.set(w, (tally.get(w) ?? 0) + 1); }
            console.log(`  ${label}`);
            [...tally.entries()].sort((a, b) => b[1] - a[1]).forEach(([w, n]) => console.log(`     ${String(n).padStart(4)}  ${(100 * n / dayIdx.length).toFixed(0).padStart(3)}%  ${w}`));
        }

        // ---------------- 5. SARMA trades ----------------
        for (const e of expects) {
            const [tm, pr] = e.trim().split(/\s+/);
            const target = hm(tm), price = Number(pr);
            console.log(`\n[5] SARMA took a trade at ~${tm} IST, entry ${price}.  Bars within +-8 bars of that time (latest day):`);
            const near = c.map((k, i) => ({ k, i })).filter(({ k }) => Math_.istDay(k.time) === lastDay && Math.abs(istMin(k.time) - target) <= 8 * (c[1].time - c[0].time) / 60);
            for (const { k, i } of near) {
                const mark = Math.abs(k.close - price) <= 2 ? "  <== close ~ SARMA entry" : "";
                console.log(`   #${i} ${ist(k.time)}  O ${f2(k.open)} H ${f2(k.high)} L ${f2(k.low)} C ${f2(k.close)}${mark}`);
                console.log(`        as app: ${explain(i, s.spotGate)}`);
                console.log(`        gate off: ${explain(i, false)}`);
            }
        }
        console.log("");
    }
}

main().catch(err => { console.error(err); process.exit(1); });
