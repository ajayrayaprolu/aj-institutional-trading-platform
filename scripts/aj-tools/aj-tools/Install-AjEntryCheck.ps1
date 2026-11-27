# File : server/utils/aj-tools/Install-AjEntryCheck.ps1
<#
 Install-AjEntryCheck.ps1
   Installs a new, standalone tool (does not touch SniperEngine.ts or anything aj-fix11/aj-fix12 already changed):

     scripts\aj-tools\tools\aj-entry-check.ts

   What it does: you give it one strike + CE/PE (e.g. 23050CE), it pulls that chart's candles from the
   SAME capture file calibrate.ts reads (logs\aj-sniper-capture.txt), runs them through the live
   AJSpotSniper engine exactly as the app currently has it configured, and reports every entry detected
   today (time, entry price, SL, T1/T2/T3, status) - so you can compare it directly against SARMA's
   entries on the same chart. Every run writes a report into .\audit\ and zips it automatically.

   Run it once to install:
     powershell -NoProfile -ExecutionPolicy Bypass -File .\Install-AjEntryCheck.ps1 [-Root <path>] [-Force]

   Then use it (as many times as you like, no reinstall needed):
     npx tsx scripts\aj-tools\tools\aj-entry-check.ts
       -> type e.g.  23050CE  and press Enter, repeat for more strikes, blank line quits
     npx tsx scripts\aj-tools\tools\aj-entry-check.ts 23050CE      (one-shot, no prompt)
#>
param([string]$Root = (Get-Location).Path, [switch]$Force)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path $Root).Path.TrimEnd('\')
$ts   = Get-Date -Format 'yyyyMMdd-HHmmss'
$Dest = Join-Path $Root 'scripts\aj-tools\tools'
$Target = Join-Path $Dest 'aj-entry-check.ts'

function Say([string]$m, [string]$c = 'Gray') { Write-Host $m -ForegroundColor $c }

if ((Test-Path $Target) -and -not $Force) {
  Copy-Item $Target ($Target + '.bak-ajtools-' + $ts)
  Say ('  existing aj-entry-check.ts backed up to ' + (Split-Path -Leaf $Target) + '.bak-ajtools-' + $ts) Yellow
}

New-Item -ItemType Directory -Force -Path $Dest | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Root 'audit') | Out-Null

$body = @'
// tools/aj-entry-check.ts   READ-ONLY. Looks up ONE strike + CE/PE's captured chart and reports
// every entry AJSpotSniper currently detects on it today - for side-by-side comparison against
// the live SARMA entries you read off the chart yourself.
//
//   npx tsx scripts\aj-tools\tools\aj-entry-check.ts
//     -> then type e.g.  23050CE   and press Enter.
//     -> repeat for as many strikes as you like; blank line (just Enter) quits.
//   or one-shot, no prompt:
//     npx tsx scripts\aj-tools\tools\aj-entry-check.ts 23050CE
//
// Reads the SAME capture file calibrate.ts reads (logs\aj-sniper-capture.txt), so the chart must
// already be open in the app with "Enable logging" ON for at least ~60s before you query it.
//
// Every run writes a report AND zips it:
//   audit\entrycheck-<STRIKE><CE|PE>-<timestamp>.txt
//   audit\entrycheck-<STRIKE><CE|PE>-<timestamp>.zip   <- hand this back for verification
//
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const FILE = process.argv.find(a => a.startsWith("--file="))?.slice(7) ?? "logs/aj-sniper-capture.txt";
const norm = (x: string): string => x.toUpperCase().replace(/\s+/g, "");
const ist = (ts: number): string => new Date((ts + 19800) * 1000).toISOString().slice(5, 16).replace("T", " ");
const f2 = (n: number | null | undefined): string => n === null || n === undefined || !Number.isFinite(n) ? "-" : n.toFixed(2);

async function loadEngine(): Promise<{ Host: any; M: any; Types: any }> {
    const base = process.cwd();
    const imp = (p: string): Promise<any> => import(pathToFileURL(path.join(base, "src/indicators/AJSpotSniper", p)).href);
    return {
        Host: await imp("AJSpotSniperHost.ts"),
        M: await imp("AJSpotSniperMath.ts"),
        Types: await imp("AJSpotSniperTypes.ts")
    };
}

function findCharts(dump: Record<string, any>, filter: string): any[] {
    const nf = norm(filter);
    return Object.values(dump).filter((x: any) => x && x.isOptionChart && norm(String(x.symbol)).includes(nf));
}

function zipIt(reportPath: string, zipPath: string): boolean {
    try {
        execFileSync(
            "powershell",
            ["-NoProfile", "-Command", `Compress-Archive -Path '${reportPath}' -DestinationPath '${zipPath}' -Force`],
            { stdio: "inherit" }
        );
        return fs.existsSync(zipPath);
    } catch (e) {
        console.error("  (zip step failed - the plain report file above is still saved) " + (e instanceof Error ? e.message : String(e)));
        return false;
    }
}

async function runOne(strikeInput: string, Host: any, M: any, Types: any): Promise<void> {
    if (!fs.existsSync(FILE)) {
        console.log(`  capture file not found: ${FILE}`);
        console.log(`  turn the app's "Enable logging" ON, keep the ${strikeInput} chart open ~60s, then try again.`);
        return;
    }

    let dump: Record<string, any>;
    try {
        dump = JSON.parse(fs.readFileSync(FILE, "utf8"));
    } catch (e) {
        console.log(`  could not parse ${FILE}: ${e instanceof Error ? e.message : String(e)}`);
        return;
    }

    const charts = findCharts(dump, strikeInput);
    if (!charts.length) {
        const have = Object.values(dump).filter((x: any) => x && x.isOptionChart).map((x: any) => x.symbol);
        console.log(`  no captured chart matches "${strikeInput}".`);
        console.log(`  charts currently in ${FILE}: ${have.join(", ") || "(none - open a chart with logging ON first)"}`);
        return;
    }

    const lines: string[] = [];
    const push = (s: string): void => { lines.push(s); console.log(s); };

    push(`AJSpotSniper entry check - query "${strikeInput}" - ${new Date().toISOString()}`);

    for (const ch of charts) {
        const c = M.normalizeCandles(ch.candles);
        if (c.length < 30) { push(`${ch.symbol}: only ${c.length} candles captured - the engine needs 30+, skipping.`); continue; }

        const settings = { ...Types.DEFAULT_AJ_SPOT_SNIPER_SETTINGS, ...(ch.settings ?? {}) };
        const res = Host.runAJSpotSniper({
            candles: ch.candles,
            spotCandles: ch.spotCandles ?? null,
            index: ch.index,
            optionType: ch.optionType,
            isOptionChart: true,
            symbol: ch.symbol,
            settings
        });
        if (!res || !res.sniper) { push(`${ch.symbol}: engine returned no result (unexpected) - skipping.`); continue; }

        const lastDay = M.istDay(c[c.length - 1].time);
        const trades = (res.sniper?.trades ?? []).filter((t: any) => M.istDay(t.time) === lastDay);

        push("=".repeat(96));
        push(`${ch.symbol}  tf=${ch.timeframe}  feed=${ch.datasource}  entryMode=${settings.entryMode}  captured=${ch.capturedAt ?? "?"}`);
        push(`bars=${c.length}  last bar=${ist(c[c.length - 1].time)}  lastClose=${f2(c[c.length - 1].close)}`);
        push("=".repeat(96));

        if (!trades.length) {
            push("  AJSpotSniper has NOT detected any entry today on this chart.");
        }
        for (const t of trades) {
            push(
                `  ${t.isReEntry ? "RE-ENTRY" : "ENTRY   "} #${t.id}  ${ist(t.time)}  @ ${f2(t.entry)}` +
                `   SL ${f2(t.sl0)}   T1 ${f2(t.t1)} T2 ${f2(t.t2)} T3 ${f2(t.t3)}` +
                `   status=${t.status}  reason=${t.reason}`
            );
        }
        push("");
    }

    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const tag = norm(strikeInput);
    fs.mkdirSync("audit", { recursive: true });
    const reportPath = path.join("audit", `entrycheck-${tag}-${stamp}.txt`);
    fs.writeFileSync(reportPath, lines.join("\n") + "\n", "utf8");

    const zipPath = path.join("audit", `entrycheck-${tag}-${stamp}.zip`);
    if (zipIt(reportPath, zipPath)) console.log(`\n  saved: ${zipPath}\n`);
    else console.log(`\n  saved: ${reportPath}\n`);
}

async function main(): Promise<void> {
    const { Host, M, Types } = await loadEngine();
    const argInput = process.argv.slice(2).find(a => !a.startsWith("--"));

    if (argInput) {
        await runOne(argInput, Host, M, Types);
        return;
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q: string): Promise<string> => new Promise(resolve => rl.question(q, resolve));
    console.log('Type a strike + CE/PE (e.g. "23050CE"), blank line to quit.');
    let done = false;
    rl.on("close", () => { if (!done) process.exit(0); });
    for (;;) {
        const line = (await ask("> ")).trim();
        if (!line) break;
        await runOne(line, Host, M, Types);
    }
    done = true;
    rl.close();
}

main().catch(e => { console.error(e); process.exit(1); });
'@

[System.IO.File]::WriteAllText($Target, $body)
Say ('  aj-entry-check.ts written -> ' + $Target) Green
Say "`nInstalled. Try it:" Green
Say '  npx tsx scripts\aj-tools\tools\aj-entry-check.ts' Gray
Say '  (then type e.g. 23050CE and press Enter)' Gray
