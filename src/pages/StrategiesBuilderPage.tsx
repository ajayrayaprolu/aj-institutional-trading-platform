//=============================================
// File : src/pages/StrategiesBuilderPage.tsx
//============================================

import { useEffect, useMemo, useState } from "react";
import { useTheme } from "../theme/useTheme";
import { useExecutionModeStatus } from "../utils/useExecutionMode";
import { savedStrategyApi } from "../services/savedStrategyApi.ts";
import StrategyAiAssistant from "./StrategyAiAssistant";
import ChartWalletMenu from "../components/ChartWalletMenu";
import ChartModeSwitches from "../components/ChartModeSwitches";

import {
    calculateStrategyIndicator,
    getSupportedStrategyIndicators
} from "../strategyBuilder/strategyIndicatorRegistry";

import { runAJSniperStrategy } from "../strategyBuilder/customstrategies/AJSniperStrategyEngine";
import type { SniperResult } from "../indicators/AJSpotSniper/AJSpotSniperTypes";
import { runAJIndicatorReplay } from "../strategyBuilder/strategyproviders/ajIndicatorReplayProvider";
import AJIndicatorReplayPanels from "../strategyBuilder/customstrategies/AJIndicatorReplayPanels";
import type { AJReplayResult } from "../strategyBuilder/customstrategies/AJIndicatorReplayTypes";

type Tab = "strategies" | "builder" | "options" | "templates";
type Rule = { id: number; left: string; period: number; operator: string; rightType: "value" | "indicator"; right: string; rightPeriod: number; value: number; join: "AND" | "OR" };
type Leg = { id: number; segment: "Options" | "Futures"; expiry: string; strikeType: string; strike: number; optionType: "CE" | "PE"; side: "BUY" | "SELL"; lots: number };
type Strategy = { id: string; name: string; underlying: string; timeframe: string; risk: number; rules: Rule[]; exit: string; legs: Leg[]; updatedAt: string; description?: string };
type Candle = { time: number; open: number; high: number; low: number; close: number; volume?: number };
type Trade = { entryTime: number; exitTime: number; entryPrice: number; exitPrice: number; pnl: number; barsHeld: number };
type Backtest = { candles: Candle[]; trades: Trade[]; pnl: number; winRate: number; profitFactor: number; maxDrawdown: number; equity: number[]; source: string };

type BacktestMode = "RULES" | "AJ_SPOT_SNIPER" | "AJ_INDICATOR";

type SniperBacktest = {
    candles: Candle[];
    result: SniperResult;
    source: string;
    index: string;
};

const STORAGE_KEY = "ajalgohomes.strategy-builder.v3";
const initialBroker = (new URLSearchParams(window.location.search).get("feed") || "fyers").toLowerCase();
const storageKeyForBroker = (broker: string) => `${STORAGE_KEY}.${broker}`;
const indicatorGroups: { group: string; items: [string, string][] }[] = [
  { group: "Trend", items: [["SMA", "Simple Moving Average"], ["EMA", "Exponential Moving Average"], ["WMA", "Weighted Moving Average"], ["VWAP", "Volume Weighted Average Price"], ["SuperTrend", "Trend-following indicator"], ["ADX", "Average Directional Index"]] },
  { group: "Momentum", items: [["RSI", "Relative Strength Index"], ["MACD", "Moving Average Convergence Divergence"], ["Stochastic", "Stochastic Oscillator"], ["CCI", "Commodity Channel Index"]] },
  { group: "Volatility", items: [["Bollinger Bands", "Volatility bands"], ["ATR", "Average True Range"]] },
  { group: "Volume", items: [["Volume", "Traded volume"], ["OBV", "On Balance Volume"]] },
  { group: "Price Action", items: [["Close", "Completed candle close"], ["Open", "Candle open"], ["High", "Candle high"], ["Low", "Candle low"]] },
];
// Searchable indicator catalogue: actual indicator entry points only. Engine, result,
// type, helper, and index files are intentionally excluded from this list.
const repositoryIndicatorNames = [
  "AC", "ADL", "ADX", "AJIndicator", "AJSpotSniper", "Alligator", "ALMA", "AO", "Aroon", "AROONOSC", "ATR",
  "BBands", "BBandsPercent", "BBPercent", "BBWidth", "BETA", "BOP", "BollingerBands", "BOS",
  "CCI", "CHO", "CHOCH", "CHOP", "CMF", "CMO", "Coppock", "CVD", "DEMA", "DMI", "Donchian",
  "DPO", "ElderRay", "EMA", "EMV", "Fisher", "FRAMA", "FVG", "GatorOscillator", "HalfTrend",
  "HistoricalVolatility", "HMA", "Ichimoku", "InsideBar", "KAMA", "Keltner", "KlingerVolumeOscillator",
  "KST", "LINREG", "LiquiditySweep", "LRSLOPE", "MACD", "MASS", "McGinley", "MEDIAN", "MedianBands",
  "MFI", "MODE", "MOM", "MoneyFlowIndex", "MovingAverage", "MovingAverageEnvelopes", "NATR", "NVI",
  "OBV", "OBVSmoothed", "OnBalanceVolume", "PivotPoints", "PO", "PPO", "PriceVolumeTrend", "PVI",
  "ROC", "RSI", "RVI", "RVOL", "RWI", "SAR", "SMA", "StandardDeviation", "STARC", "STC",
  "Stochastic", "StochRSI", "SuperTrend", "T3", "TEMA", "TRANGE", "TRIMA", "TRIX", "TSF", "TSI",
  "UlcerIndex", "ULTOSC", "UO", "VAR", "VI", "VIDYA", "VOLOSC", "VROC", "VWAP", "VWMA",
  "WilliamsFractals", "WilliamsR", "Williams_R", "WMA", "ZLEMA", "Open", "High", "Low", "Close", "Volume"
];
const indicatorNames = Array.from(new Set([...indicatorGroups.flatMap(g => g.items.map(x => x[0])), ...repositoryIndicatorNames]));
const describeIndicator = (name: string): string => ({
  AJIndicator: "AJ institutional indicator", ADX: "Average Directional Index", ATR: "Average True Range",
  EMA: "Exponential Moving Average", RSI: "Relative Strength Index", SMA: "Simple Moving Average",
  VWAP: "Volume Weighted Average Price", WMA: "Weighted Moving Average", BOS: "Break of Structure",
  CHOCH: "Change of Character", CVD: "Cumulative Volume Delta", FVG: "Fair Value Gap",
  InsideBar: "Inside Bar pattern", LiquiditySweep: "Liquidity Sweep pattern", MACD: "Moving Average Convergence Divergence",
  Stochastic: "Stochastic Oscillator", BollingerBands: "Bollinger Bands", WilliamsR: "Williams %R",
  Open: "Candle open", High: "Candle high", Low: "Candle low", Close: "Completed candle close", Volume: "Traded volume"
} as Record<string, string>)[name] || name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2") + " indicator";
const templates = [
  { name: "EMA Trend Crossover", category: "Trend", desc: "Trade a fast EMA cross with a slower trend filter.", rules: [{ left: "EMA", period: 9, operator: "crosses above", rightType: "indicator" as const, right: "EMA", rightPeriod: 21, value: 0, join: "AND" as const }] },
  { name: "RSI Mean Reversion", category: "Momentum", desc: "Look for an RSI recovery from oversold territory.", rules: [{ left: "RSI", period: 14, operator: "crosses above", rightType: "value" as const, right: "value", rightPeriod: 14, value: 30, join: "AND" as const }] },
  { name: "VWAP Trend Filter", category: "Intraday", desc: "Use price relative to VWAP as a directional filter.", rules: [{ left: "Close", period: 1, operator: "is above", rightType: "indicator" as const, right: "VWAP", rightPeriod: 1, value: 0, join: "AND" as const }] },
  { name: "Defined-Risk Iron Condor", category: "Options", desc: "Start a four-leg options structure; add live quotes before using payoff or margin outputs.", rules: [{ left: "RSI", period: 14, operator: "is below", rightType: "value" as const, right: "value", rightPeriod: 14, value: 70, join: "AND" as const }] },
];
const makeRule = (id: number): Rule => ({ id, left: "EMA", period: 9, operator: "crosses above", rightType: "indicator", right: "EMA", rightPeriod: 21, value: 50, join: "AND" });
const makeLeg = (id: number): Leg => ({ id, segment: "Options", expiry: "Current weekly", strikeType: "ATM", strike: 0, optionType: "CE", side: "BUY", lots: 1 });
const readSaved = (broker = initialBroker): Strategy[] => { try { const raw = localStorage.getItem(storageKeyForBroker(broker)); return raw ? JSON.parse(raw) as Strategy[] : []; } catch { return []; } };
const money = (n: number) => `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const toMs = (v: unknown) => { if (typeof v === "number" && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v; const n = Number(v); if (v !== "" && Number.isFinite(n)) return n < 1e12 ? n * 1000 : n; const d = Date.parse(String(v ?? "")); return Number.isFinite(d) ? d : NaN; };
function normalizeCandles(payload: unknown): Candle[] {
  let rows: unknown = payload;
  if (rows && typeof rows === "object" && !Array.isArray(rows)) { const o = rows as Record<string, unknown>; rows = o.candles ?? o.data ?? o.history ?? o.result ?? o.rows ?? []; if (rows && typeof rows === "object" && !Array.isArray(rows)) { const n = rows as Record<string, unknown>; rows = n.candles ?? n.data ?? []; } }
  if (!Array.isArray(rows)) return [];
  return rows.map((v): Candle | null => { let c: Candle; if (Array.isArray(v) && v.length >= 5) c = { time: toMs(v[0]), open: Number(v[1]), high: Number(v[2]), low: Number(v[3]), close: Number(v[4]), volume: Number(v[5] ?? 0) }; else if (v && typeof v === "object") { const r = v as Record<string, unknown>; c = { time: toMs(r.time ?? r.timestamp ?? r.ts ?? r.date ?? r.t), open: Number(r.open ?? r.o), high: Number(r.high ?? r.h), low: Number(r.low ?? r.l), close: Number(r.close ?? r.c), volume: Number(r.volume ?? r.v ?? 0) }; } else return null; return Number.isFinite(c.time) && [c.open,c.high,c.low,c.close].every(Number.isFinite) ? c : null; }).filter((x): x is Candle => !!x).sort((a,b) => a.time-b.time).filter((c,i,a) => i === 0 || c.time !== a[i-1].time);
}
function ema(v: number[], p: number) { const a = 2 / (p + 1); let cur = v[0] ?? 0; return v.map((x,i) => { cur = i ? a*x + (1-a)*cur : x; return cur; }); }
function rsi(v: number[], p: number) { const out = Array(v.length).fill(50) as number[]; for (let i=p;i<v.length;i++) { let g=0,l=0; for (let j=i-p+1;j<=i;j++) { const d=v[j]-v[j-1]; g += Math.max(0,d); l += Math.max(0,-d); } out[i] = l === 0 ? 100 : 100 - 100/(1+g/l); } return out; }
function runRuleBacktest(candles: Candle[], rules: Rule[], capital: number, qty: number, feePct: number, exitRule: string): Backtest {
const close = candles.map(c => c.close);

if (!rules.length) {
    throw new Error(
        "Add at least one entry condition before running a backtest."
    );
}

const supportedIndicators = new Set(
    getSupportedStrategyIndicators()
);

const indicatorAliases: Record<string, string> = {
    "Bollinger Bands": "BollingerBands"
};

const series = (
    name: string,
    period: number
): number[] | null => {
    const id = indicatorAliases[name] ?? name;

    if (!supportedIndicators.has(id)) {
        return null;
    }

    try {
        const result = calculateStrategyIndicator(
            id,
            candles,
            period
        );

        const output = Object.values(result)[0];

        if (!output || output.length !== candles.length) {
            return null;
        }

        return output;
    } catch {
        return null;
    }
};

for (const rule of rules) {
    if (!series(rule.left, rule.period)) {
        throw new Error(
            `Indicator "${rule.left}" is not available in the historical numeric registry.`
        );
    }

    if (
        rule.rightType === "indicator" &&
        !series(rule.right, rule.rightPeriod)
    ) {
        throw new Error(
            `Comparison indicator "${rule.right}" is not available in the historical numeric registry.`
        );
    }
}
  const values = rules.map(r => ({ r, left: series(r.left,r.period), right: r.rightType === "indicator" ? series(r.right,r.rightPeriod) : close.map(()=>r.value) }));
  const signal = (i: number) => values.map(({r,left,right}) => { if (!left || !right) return false; const a=left[i], b=right[i], prevA=left[i-1], prevB=right[i-1]; switch(r.operator) { case "crosses above": return prevA <= prevB && a > b; case "crosses below": return prevA >= prevB && a < b; case "is above": return a > b; case "is below": return a < b; case "equals": return Math.abs(a-b)<0.00001; case "is rising": return a>prevA; case "is falling": return a<prevA; default: return false; } }).reduce((acc, ok, i) => i === 0 ? ok : rules[i].join === "OR" ? acc || ok : acc && ok, false);
  const trades: Trade[]=[]; let entry: {i:number;p:number}|null=null; const fastExit=ema(close,9), slowExit=ema(close,21), rsiExit=rsi(close,14); for(let i=1;i<candles.length;i++){ const buy=signal(i); const reverseCross=fastExit[i-1]>=slowExit[i-1]&&fastExit[i]<slowExit[i]; const rsiExitSignal=rsiExit[i-1]<=70&&rsiExit[i]>70; const shouldExit=exitRule.toLowerCase().includes("rsi")?rsiExitSignal:exitRule.toLowerCase().includes("opposite")||exitRule.toLowerCase().includes("ema")?reverseCross:!buy; if(buy&&!entry) entry={i,p:close[i]}; else if(entry&&shouldExit){ const pnl=(close[i]-entry.p)*qty-(entry.p+close[i])*qty*feePct/100; trades.push({entryTime:candles[entry.i].time,exitTime:candles[i].time,entryPrice:entry.p,exitPrice:close[i],pnl,barsHeld:i-entry.i}); entry=null; } }
  if(entry&&candles.length>entry.i+1){ const i=candles.length-1; const pnl=(close[i]-entry.p)*qty-(entry.p+close[i])*qty*feePct/100; trades.push({entryTime:candles[entry.i].time,exitTime:candles[i].time,entryPrice:entry.p,exitPrice:close[i],pnl,barsHeld:i-entry.i}); }
  let balance=capital, peak=capital, maxDrawdown=0; const equity=[capital]; for(const t of trades){balance+=t.pnl;equity.push(balance);peak=Math.max(peak,balance);maxDrawdown=Math.max(maxDrawdown,peak-balance);} const wins=trades.filter(t=>t.pnl>0), losses=trades.filter(t=>t.pnl<0); const grossWin=wins.reduce((s,t)=>s+t.pnl,0),grossLoss=Math.abs(losses.reduce((s,t)=>s+t.pnl,0));
  return {candles,trades,pnl:trades.reduce((s,t)=>s+t.pnl,0),winRate:trades.length?wins.length/trades.length*100:0,profitFactor:grossLoss?grossWin/grossLoss:grossWin?Infinity:0,maxDrawdown,equity,source:"Historical candles returned by the selected broker API endpoint"};
}
function PreviewChart({
    candles,
    trades,
    sniperEntries = []
}: {
    candles: Candle[];
    trades?: Trade[];
    sniperEntries?: { time: number; price: number }[];
}) {
  const data = candles.slice(-72); if (!data.length) return <div className="aj-empty-chart">Run a backtest to load historical candles and trade signals.</div>;
  const min=Math.min(...data.map(c=>c.low)), max=Math.max(...data.map(c=>c.high)), range=max-min||1; 
  const x=(i:number)=>24+i*(690/Math.max(1,data.length-1)); 
  const y=(v:number)=>18+(max-v)/range*205; 
  const closes=data.map(c=>c.close); 
  const e9=ema(closes,9),e21=ema(closes,21);
  const marks=trades??[];
  return <svg viewBox="0 0 740 280" className="aj-chart-svg" role="img" aria-label="Candlestick chart with EMA overlays and trade markers"><defs><linearGradient id="ajChartFade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0ea5e9" stopOpacity=".10"/><stop offset="1" stopColor="#0ea5e9" stopOpacity="0"/></linearGradient></defs>{[0,1,2,3,4].map(i=><g key={i}><line x1="20" x2="720" y1={20+i*50} y2={20+i*50} stroke="#243247" strokeDasharray="3 4"/><text x="724" y={24+i*50} fill="#8393ac" fontSize="10">{(max-(range*i/4)).toFixed(0)}</text></g>)}<path d={`M ${data.map((c,i)=>`${x(i)},${y(c.close)}`).join(" L ")} L ${x(data.length-1)},245 L ${x(0)},245 Z`} fill="url(#ajChartFade)"/>{data.map((c,i)=>{const up=c.close>=c.open;const yy=y(Math.max(c.open,c.close)),hh=Math.max(2,Math.abs(y(c.open)-y(c.close)));return <g key={c.time}><line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={y(c.low)} stroke={up?"#10b981":"#fb5366"} strokeWidth="1.2"/><rect x={x(i)-3} y={yy} width="6" height={hh} rx="1" fill={up?"#10b981":"#fb5366"}/></g>;})}<path d={`M ${e9.map((v,i)=>`${x(i)},${y(v)}`).join(" L ")}`} fill="none" stroke="#36a3ff" strokeWidth="1.8"/><path d={`M ${e21.map((v,i)=>`${x(i)},${y(v)}`).join(" L ")}`} fill="none" stroke="#c084fc" strokeWidth="1.8"/>
  {marks.slice(-20).map((t,i)=>{const ix=data.findIndex(c=>c.time===t.entryTime);return ix>=0?<g key={i}><circle cx={x(ix)} cy={y(t.entryPrice)-9} r="7" fill="#059669"/><text x={x(ix)} y={y(t.entryPrice)-6} textAnchor="middle" fontSize="8" fontWeight="800" fill="#fff">B</text></g>:null;})}
  {sniperEntries.slice(-20).map((t, i) => {
    const ix = data.findIndex(c => c.time === t.time);

    return ix >= 0 ? (
        <g key={`sniper-entry-${i}`}>
            <circle
                cx={x(ix)}
                cy={y(t.price) - 10}
                r="8"
                fill="#d97706"
            />
            <text
                x={x(ix)}
                y={y(t.price) - 7}
                textAnchor="middle"
                fontSize="8"
                fontWeight="800"
                fill="#fff"
            >
                S
            </text>
        </g>
    ) : null;
})}
  <text x="22" y="269" fill="#8192aa" fontSize="10">Historical candles · last {data.length} bars</text></svg>;
}
function EquityChart({ equity }: { equity: number[] }) { if (!equity.length) return <div className="aj-empty-chart">Equity curve appears after a successful backtest.</div>; const lo=Math.min(...equity),hi=Math.max(...equity),range=hi-lo||1; const pts=equity.map((v,i)=>`${20+i*460/Math.max(1,equity.length-1)},${120-(v-lo)/range*90}`).join(" "); return <svg viewBox="0 0 500 150" className="aj-equity-svg"><defs><linearGradient id="ajEquityFade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#00d6a0" stopOpacity=".22"/><stop offset="1" stopColor="#00d6a0" stopOpacity="0"/></linearGradient></defs>{[0,1,2,3].map(i=><line key={i} x1="18" x2="485" y1={20+i*34} y2={20+i*34} stroke="#243247" strokeDasharray="3 4"/>)}<polygon points={`20,130 ${pts} ${20+(equity.length-1)*460/Math.max(1,equity.length-1)},130`} fill="url(#ajEquityFade)"/><polyline points={pts} fill="none" stroke="#00d6a0" strokeWidth="2.2" strokeLinejoin="round"/></svg>; }

const STRATEGY_PREVIEW_BASE_TIME = Date.now();
let strategyIdSequence = 0;
function nextStrategyItemId(): number {
  strategyIdSequence += 1;
  return STRATEGY_PREVIEW_BASE_TIME + strategyIdSequence;
}

export default function StrategiesBuilderPage() {
  const { theme } = useTheme();
  const [aiOpen,setAiOpen]=useState(false); const [tab,setTab]=useState<Tab>("builder");
  const [saved,setSaved]=useState<Strategy[]>(()=>readSaved(initialBroker)); 
  const [editingStrategyId,setEditingStrategyId]=useState<string|null>(null); 
  const [editingBroker,setEditingBroker]=useState(initialBroker); const [search,setSearch]=useState(""); 
  const [name,setName]=useState("NIFTY EMA RSI Trend"); 
  const [description,setDescription]=useState("Buy CE when EMA(9) crosses above EMA(21) and RSI > 50. Exit on reverse crossover or stop loss."); 
  const [underlying,setUnderlying]=useState("NIFTY"); const [timeframe,setTimeframe]=useState("5m");
  const [expiry,setExpiry]=useState("Current weekly"); const [risk,setRisk]=useState(1); 
  const [capital,setCapital]=useState(100000); const [quantity,setQuantity]=useState(1); 
  const [feePct,setFeePct]=useState(0.03); 
  const [rules,setRules]=useState<Rule[]>([{...makeRule(1)},{id:2,left:"RSI",period:14,operator:"is above",rightType:"value",right:"value",rightPeriod:14,value:50,join:"AND"}]); 
  const [exit,setExit]=useState("EMA(9) crosses below EMA(21) or stop-loss"); 
  const [legs,setLegs]=useState<Leg[]>([makeLeg(1),{...makeLeg(2),id:2,optionType:"PE",side:"SELL",strikeType:"OTM"}]); 
  const [collapsedGroups,setCollapsedGroups]=useState<string[]>(()=>indicatorGroups.map(g=>g.group)); 
  const [query,setQuery]=useState(""); 
  const [favoriteIndicators,setFavoriteIndicators]=useState<string[]>(()=>{try{const raw=localStorage.getItem("ajalgohomes.strategy-builder.indicator-favorites.v1");return raw?JSON.parse(raw) as string[]:[];}catch{return [];}}); 
  const [notice,setNotice]=useState(""); 
  const [validation,setValidation]=useState<string[]>([]); 
  
  const [backtest,setBacktest]=useState<Backtest|null>(null); const [loading,setLoading]=useState(false); 
  const [broker,setBroker]=useState(initialBroker); const [symbol,setSymbol]=useState("NSE:NIFTY50-INDEX"); 
  const [from,setFrom]=useState(()=>{const d=new Date();d.setDate(d.getDate()-90);return d.toISOString().slice(0,10)}); 
  const [to,setTo]=useState(()=>new Date().toISOString().slice(0,10)); const [chartTab,setChartTab]=useState("Chart & Signals"); 
  const [settingsTab,setSettingsTab]=useState("Strategy Settings");
  
  type LiveIndexQuote = { symbol?: string; name?: string; available?: boolean; ltp?: number | null; change?: number | null; changePercent?: number | null; previousClose?: number | null; source?: string; retrievedAt?: string };
  const [marketQuotes,setMarketQuotes]=useState<LiveIndexQuote[]>([]);

  const [backtestMode, setBacktestMode] = useState<BacktestMode>("RULES");
  const [sniperBacktest, setSniperBacktest] = useState<SniperBacktest | null>(null);
  const [ajReplay, setAjReplay] = useState<AJReplayResult | null>(null);

  const dark=theme!=="light";
  useEffect(()=>{try{localStorage.setItem(storageKeyForBroker(broker),JSON.stringify(saved));}catch{/* local storage may be unavailable */}},[saved,broker]);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setSaved(readSaved(broker));
      setNotice(`Loading ${broker.toUpperCase()} strategies…`);
      try {
        const { strategies } = await savedStrategyApi.list(broker);
        if (active && Array.isArray(strategies)) {
          setSaved(strategies as Strategy[]);
        }
      } catch (error) {
        if (active) setNotice(`Server strategy sync failed for ${broker.toUpperCase()}: ${error instanceof Error ? error.message : "unknown error"}. Browser-only copy retained.`);
      }
    });
    return () => { active = false; };
  }, [broker]);
  const filteredSaved=useMemo(()=>saved.filter(s=>s.name.toLowerCase().includes(search.toLowerCase())),[saved,search]);
  const queryMatches=useMemo(()=>{const term=query.trim().toLowerCase();return repositoryIndicatorNames.filter(name=>term.length===1?name.toLowerCase().startsWith(term):name.toLowerCase().includes(term)).sort((a,b)=>a.localeCompare(b));},[query]);
  const displayedIndicatorGroups = useMemo(() => {
    const favoriteItems: [string, string][] = favoriteIndicators.map(name => [name, describeIndicator(name)]);
    const groups = indicatorGroups.map(g => g.group === "Price Action"
      ? { ...g, items: Array.from(new Map([...g.items, ...favoriteItems].map(item => [item[0], item])).values()) }
      : g);
    return [
      { group: "Favourites ★", items: favoriteItems },
      ...groups
    ];
  }, [favoriteIndicators]);
  const visibleIndicators=displayedIndicatorGroups.flatMap(g=>g.items).filter(i=>!query.trim()||`${i[0]} ${i[1]}`.toLowerCase().includes(query.toLowerCase()));
  useEffect(()=>{try{localStorage.setItem("ajalgohomes.strategy-builder.indicator-favorites.v1",JSON.stringify(favoriteIndicators));}catch{/* local storage may be unavailable */}},[favoriteIndicators]);
  const toggleFavoriteIndicator=(indicator:string)=>setFavoriteIndicators(curr=>curr.includes(indicator)?curr.filter(x=>x!==indicator):[...curr,indicator]);
  const palette={bg:dark?"#050b16":"#eef3f9",panel:dark?"#0b1423":"#fff",panel2:dark?"#101c2e":"#f8fafc",line:dark?"#243247":"#d7e1ed",text:dark?"#eaf2ff":"#15243a",muted:dark?"#91a3bc":"#61728a"};
  const feed=broker || "fyers";
  const executionModeStatus = useExecutionModeStatus(feed);

  useEffect(()=>{
    let active=true;
    let inFlight=false;
    const controller=new AbortController();
    const refreshMarketQuotes=async()=>{
      if(inFlight)return;
      inFlight=true;
      try{
        const response=await fetch(`/api/broker-readonly/${encodeURIComponent(feed)}/market-snapshot`,{credentials:"include",cache:"no-store",signal:controller.signal,headers:{Accept:"application/json"}});
        const payload=await response.json().catch(()=>null) as {success?:boolean;quotes?:LiveIndexQuote[];message?:string;source?:string}|null;
        if(!response.ok||!payload?.success||!Array.isArray(payload.quotes)){
          throw new Error(payload?.message||`Market quote request failed (${response.status}).`);
        }
        if(!active)return;
        const quotes=payload.quotes.filter(q=>q&&typeof q==="object");
        setMarketQuotes(quotes);
      }catch(error){
        if(!active||(error instanceof DOMException&&error.name==="AbortError"))return;
        setMarketQuotes([]);
      }finally{inFlight=false;}
    };
    void refreshMarketQuotes();
    const timer=window.setInterval(()=>void refreshMarketQuotes(),10000);
    return()=>{active=false;controller.abort();window.clearInterval(timer);};
  },[feed]);

  useEffect(()=>{
    const onBrokerChange=() => {
      const parsed = new URLSearchParams(window.location.search).get("feed");
      if (!parsed || parsed.toLowerCase() === broker.toLowerCase()) return;
      setBroker(parsed.toLowerCase());
    };
    window.addEventListener("aj:broker-change", onBrokerChange);
    // Also react to programmatic history navigation (back/forward) that changes the feed param.
    const onPopState=() => {
      const parsed = new URLSearchParams(window.location.search).get("feed");
      if (parsed && parsed.toLowerCase() !== broker.toLowerCase()) setBroker(parsed.toLowerCase());
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("aj:broker-change", onBrokerChange);
      window.removeEventListener("popstate", onPopState);
    };
  },[broker]);
  const findIndexQuote=(key:"nifty"|"banknifty"|"sensex")=>{
    const matches=(q:LiveIndexQuote)=>{
      const value=`${q.name||""} ${q.symbol||""}`.toUpperCase().replace(/[^A-Z0-9]/g,"");
      if(key==="nifty")return value.includes("NIFTY50")||value.includes("NIFTYINDEX")||value.includes("NIFTY")&&!value.includes("BANK")&&!value.includes("FIN");
      if(key==="banknifty")return value.includes("BANKNIFTY")||value.includes("NIFTYBANK")||value.includes("BANKNIFTY");
      return value.includes("SENSEX");
    };
    return marketQuotes.find(matches);
  };
  const formatQuotePrice=(q?:LiveIndexQuote)=>q?.available&&Number.isFinite(Number(q.ltp))?Number(q.ltp).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2}):"Quote unavailable";
  const formatQuoteChange=(q?:LiveIndexQuote)=>q?.available&&Number.isFinite(Number(q.changePercent))?`${Number(q.changePercent)>=0?"+":""}${Number(q.changePercent).toFixed(2)}%`:null;
  const css=`.aj-work{color-scheme:${dark?"dark":"light"};min-height:100vh;background:${palette.bg};color:${palette.text};font-family:Inter,ui-sans-serif,system-ui,-apple-system,sans-serif;padding:0 22px 24px;box-sizing:border-box;font-size:12px}.aj-top{height:48px;margin:0 -22px 18px;padding:0 22px;display:flex;align-items:center;gap:20px;background:${dark?"#071120":"#fff"};border-bottom:1px solid ${palette.line};white-space:nowrap;overflow:auto}.aj-brand{font-size:19px;font-weight:850;letter-spacing:-.6px}.aj-nav{display:flex;align-items:stretch;gap:4px;height:100%}.aj-nav button{border:0;border-bottom:2px solid transparent;background:transparent;color:${palette.muted};padding:0 11px;cursor:pointer;font-size:12px}.aj-nav button.active{color:${palette.text};border-bottom-color:#1687ff;background:${dark?"#10233c":"#eaf3ff"}}.aj-broker{margin-left:auto;display:flex;align-items:center;gap:8px}.aj-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;margin-bottom:16px}.aj-head h1{font-size:26px;margin:0 0 5px;letter-spacing:-.8px}.aj-head p{color:${palette.muted};margin:0;line-height:1.5}.aj-market{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.aj-chip{border:1px solid ${palette.line};border-radius:8px;padding:9px 11px;background:${palette.panel};font-weight:700;white-space:nowrap}.aj-wallet{display:contents}${dark?"":`.aj-wallet>button,.aj-wallet>:first-child>button:first-of-type{background:#fff!important;border:1px solid ${palette.line}!important;color:#0866f5!important}`}.aj-tabs{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:11px}.aj-btn{border:1px solid ${palette.line};border-radius:8px;background:${palette.panel};color:${palette.text};padding:9px 12px;font-size:12px;font-weight:650;cursor:pointer;white-space:nowrap}.aj-btn:hover{border-color:#2386ff}.aj-btn:active{transform:translateY(1px);filter:brightness(.92);box-shadow:inset 0 2px 4px rgba(0,0,0,.18)}.aj-btn:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}.aj-save-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:16px}.aj-save-feedback{color:${dark?"#84cc16":"#3f6212"};background:rgba(132,204,22,.10);border:1px solid rgba(132,204,22,.38);border-radius:8px;padding:8px 11px;font-size:11px;font-weight:700;line-height:1.45;flex:1;min-width:220px}.aj-btn.primary{background:#0866f5;border-color:#0866f5;color:#fff}.aj-btn.active{background:${dark?"#102c50":"#e7f1ff"};border-color:#1677ff;color:${dark?"#c8e1ff":"#075bc4"}}.aj-layout{display:grid;grid-template-columns:minmax(205px,258px) minmax(430px,1fr) minmax(340px,488px);gap:10px;align-items:stretch}.aj-panel{background:${palette.panel};border:1px solid ${palette.line};border-radius:12px;min-width:0;overflow:hidden}.aj-panel-head{padding:12px 13px;border-bottom:1px solid ${palette.line};display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:800;font-size:13px}.aj-panel-body{padding:11px}.aj-field{width:100%;min-width:0;box-sizing:border-box;background:${dark?"#071120":"#fff"};color:${palette.text};border:1px solid ${palette.line};border-radius:7px;padding:8px 9px;font:inherit}.aj-label{display:block;color:${palette.muted};font-size:11px;margin-bottom:5px}.aj-field-wrap{min-width:0}.aj-ind-search{margin:10px;width:calc(100% - 20px)}.aj-group-title{background:${palette.panel2};padding:8px 11px;color:${palette.text};font-weight:750;display:flex;justify-content:space-between}.aj-ind{width:100%;display:flex;align-items:center;gap:9px;border:1px solid transparent;background:transparent;color:${palette.text};text-align:left;padding:8px 10px;cursor:pointer}.aj-ind:hover,.aj-ind.selected{background:${dark?"#102a49":"#eaf3ff"};border-color:#1677ff;border-radius:7px}.aj-ind-icon{width:34px;height:31px;border-radius:6px;background:${palette.panel2};display:grid;place-items:center;color:#21a8ff;font-size:18px}.aj-ind small{display:block;color:${palette.muted};font-size:10px;margin-top:3px}.aj-workspace-head{display:flex;gap:7px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 11px;border-bottom:1px solid ${palette.line}}.aj-workspace-title{font-size:13px;font-weight:800}.aj-mini-fields{display:flex;gap:6px;align-items:center}.aj-mini-fields .aj-field{width:85px;padding:7px}.aj-flow{padding:10px;display:grid;gap:10px}.aj-flow-card{border:1px solid #0b9d79;border-radius:8px;background:${dark?"#091b22":"#f0fdfa"};overflow:hidden}.aj-flow-card.exit{border-color:#a855f7;background:${dark?"#1b1027":"#faf5ff"}}.aj-flow-card.action{border-color:#2386ff;background:${dark?"#0a1b32":"#eff6ff"}}.aj-flow-label{display:inline-flex;align-items:center;gap:8px;padding:7px 10px;background:#079b79;color:white;font-weight:800;border-radius:0 0 8px 0}.aj-flow-card.exit .aj-flow-label{background:#8b36db}.aj-flow-card.action .aj-flow-label{background:#126ff4}.aj-rule-row{display:grid;grid-template-columns:minmax(80px,1fr) 66px minmax(100px,1.1fr) minmax(80px,1fr) 66px 28px;gap:6px;padding:7px 9px;align-items:center}.aj-rule-row .aj-field{padding:7px 8px}.aj-rule-join{margin:0 10px 8px;width:60px}.aj-add-row{margin:0 10px 9px;width:calc(100% - 20px);border:1px dashed ${palette.line};background:transparent;color:${palette.muted};border-radius:7px;padding:8px;cursor:pointer}.aj-action-row{display:flex;align-items:center;gap:8px;padding:10px;flex-wrap:wrap}.aj-action-row .aj-field{width:110px}.aj-settings-tabs{display:flex;gap:4px;padding:10px 10px 0;overflow:auto}.aj-settings-tabs .aj-btn{padding:8px;font-size:11px}.aj-settings-body{padding:12px 13px}.aj-section-title{font-size:12px;font-weight:850;margin:4px 0 10px}.aj-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.aj-form-grid .wide{grid-column:1/-1}.aj-inline{display:flex;gap:7px;align-items:center}.aj-toggle{display:flex;background:${palette.panel2};border:1px solid ${palette.line};border-radius:7px;padding:3px;gap:3px}.aj-toggle button{background:transparent;border:0;color:${palette.muted};border-radius:5px;padding:7px 10px;cursor:pointer}.aj-toggle button.active{background:#0866f5;color:#fff}.aj-metrics{display:grid;grid-template-columns:repeat(5,minmax(90px,1fr));gap:8px;margin-bottom:10px}.aj-metric{background:${palette.panel2};border:1px solid ${palette.line};border-radius:8px;padding:10px}.aj-metric span{display:block;color:${palette.muted};font-size:10px;margin-bottom:7px}.aj-metric strong{font-size:15px;color:${dark?"#00d6a0":"#047857"}}.aj-chart-svg [stroke="#243247"],.aj-equity-svg [stroke="#243247"]{stroke:${palette.line}}.aj-bottom{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.85fr);gap:10px;margin-top:10px}.aj-chart-tabs{display:flex;gap:5px;flex-wrap:wrap;padding:8px;border-bottom:1px solid ${palette.line}}.aj-chart-tabs .aj-btn{padding:7px 9px;font-size:11px}.aj-chart-svg{width:100%;display:block;min-height:210px}.aj-equity-svg{width:100%;display:block}.aj-empty-chart{padding:42px 16px;text-align:center;color:${palette.muted};line-height:1.6}.aj-notice{padding:9px 11px;margin-bottom:10px;border-radius:8px;border:1px solid ${palette.line};background:${palette.panel2};color:${palette.muted};line-height:1.5}.aj-leg{border:1px solid ${palette.line};border-radius:8px;padding:9px;margin-bottom:9px}.aj-leg-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.aj-results{padding:12px}.aj-results h3{margin:0 0 12px;font-size:13px}.aj-status{font-size:10px;color:${palette.muted};line-height:1.5}.aj-footer{padding:13px 2px;color:${palette.muted};font-size:10px}.aj-table{width:100%;border-collapse:collapse}.aj-table th,.aj-table td{padding:8px;border-bottom:1px solid ${palette.line};text-align:left;font-size:11px}.aj-table th{color:${palette.muted}}@media(max-width:1250px){.aj-layout{grid-template-columns:220px minmax(0,1fr)}.aj-settings{grid-column:1/-1}.aj-bottom{grid-template-columns:1fr 1fr}}@media(max-width:850px){.aj-work{padding:0 10px 20px}.aj-top{margin:0 -10px 14px;padding:0 10px}.aj-head{flex-direction:column}.aj-layout,.aj-bottom{grid-template-columns:1fr}.aj-settings{grid-column:auto}.aj-rule-row{grid-template-columns:1fr 1fr}.aj-rule-row .aj-delete{grid-column:2;justify-self:end}.aj-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.aj-mini-fields{flex-wrap:wrap}.aj-market{display:none}}`;
  const modeForIndicator = (indicator: string): BacktestMode => {
    if (indicator === "AJIndicator") return "AJ_INDICATOR";
    if (indicator === "AJSpotSniper") return "AJ_SPOT_SNIPER";
    return "RULES";
  };
  const applyIndicatorBacktestMode = (indicator: string) => {
    const nextMode = modeForIndicator(indicator);
    if (backtestMode !== nextMode) {
      // Do not show results produced by a different engine after the mode changes.
      setBacktest(null);
      setSniperBacktest(null);
      setAjReplay(null);
    }
    setBacktestMode(nextMode);
    setValidation([]);
    setNotice(
      nextMode === "AJ_INDICATOR"
        ? "AJIndicator selected. Backtest mode switched to AJ Indicator historical replay."
        : nextMode === "AJ_SPOT_SNIPER"
        ? "AJSpotSniper selected. Backtest mode switched to AJ Spot Sniper; use an option-premium historical symbol."
        : `${indicator} selected. Backtest mode switched to Rule Strategy.`
    );
  };
  const setRule=(id:number,patch:Partial<Rule>)=>{
    setRules(curr=>curr.map(r=>r.id===id?{...r,...patch}:r));
    // Indicator changes in either side of an entry condition drive the default engine.
    const selectedIndicator =
      typeof patch.left === "string"
        ? patch.left
        : typeof patch.right === "string" && patch.right !== "value"
        ? patch.right
        : null;
    if (selectedIndicator) applyIndicatorBacktestMode(selectedIndicator);
  };
  const setLeg=(id:number,patch:Partial<Leg>)=>setLegs(curr=>curr.map(l=>l.id===id?{...l,...patch}:l));
  function applyAiDraft(draft: { name: string; description: string; underlying: string; timeframe: string; direction: string; indicators: Array<{name:string;parameters:Record<string,number|string>}>; entryConditions: Array<{indicator:string;operator:string;value:string|number;rationale?:string}>; exitConditions: Array<{condition:string;rationale?:string}>; risk: {stopLossPercent:number;targetPercent:number;riskPerTradePercent:number;leverage:number}; positionSizing:string; assumptions:string[]; validationWarnings:string[] }) {
    // AI Assistant creates a new draft. Never inherit the ID of the last saved strategy.
    setEditingStrategyId(null);
    setEditingBroker(broker);
    const supported = new Set(indicatorNames);
    const nextRules: Rule[] = draft.entryConditions.slice(0, 100).map((condition, index) => {
      const indicator = supported.has(condition.indicator) ? condition.indicator : (supported.has(draft.indicators[index]?.name) ? draft.indicators[index].name : "EMA");
      const op = ["crosses above","crosses below","is above","is below","equals","is rising","is falling"].includes(condition.operator) ? condition.operator : "is rising";
      const value = typeof condition.value === "number" ? condition.value : Number(condition.value);
      return { id: Date.now() + index, left: indicator, period: Math.max(1, Number(draft.indicators.find(x=>x.name===indicator)?.parameters?.period ?? 14)), operator: op, rightType: "value", right: "value", rightPeriod: 14, value: Number.isFinite(value) ? value : 0, join: "AND" };
    });
    setName(draft.name.slice(0,120)); setDescription([draft.description, `Direction: ${draft.direction}. Position sizing: ${draft.positionSizing}.`, `AI assumptions: ${draft.assumptions.join("; ")}`, `Validation warnings: ${draft.validationWarnings.join("; ")}`, `Exit conditions: ${draft.exitConditions.map(x=>x.condition).join("; ")}`].filter(Boolean).join("\n"));
    setUnderlying(draft.underlying.slice(0,80)); setTimeframe(draft.timeframe); setRisk(draft.risk.riskPerTradePercent); setExit(draft.exitConditions.map(x=>x.condition).join(" OR ") || `Stop loss ${draft.risk.stopLossPercent}% / target ${draft.risk.targetPercent}%`);
    setRules(nextRules.length ? nextRules : [makeRule(nextStrategyItemId())]); setValidation([]); setBacktest(null); setTab("builder"); setNotice("AI draft applied to the visual builder. Review every rule and risk value, then save. No orders were placed.");
  }
  function newStrategy(){setEditingStrategyId(null);setEditingBroker(broker);setName("Untitled Strategy");setDescription("");setUnderlying("NIFTY");setTimeframe("5m");setRules([makeRule(nextStrategyItemId())]);setLegs([makeLeg(nextStrategyItemId())]);setValidation([]);setBacktest(null);setTab("builder");setNotice("New strategy draft started. Saving creates a new strategy.");}
  function validate(){const errors:string[]=[];if(!name.trim())errors.push("Enter a strategy name.");if(!rules.length)errors.push("Add at least one entry condition.");if(!legs.length)errors.push("Add at least one position leg.");if(rules.some(r=>r.period<1||(r.rightType==="indicator"&&r.rightPeriod<1)))errors.push("Indicator periods must be at least 1.");if(legs.some(l=>l.lots<1))errors.push("Each leg must have at least one lot.");setValidation(errors);setNotice(errors.length?"Configuration needs attention before it can be saved or tested.":"Configuration checks passed. Market-data, options pricing and broker execution remain separate integrations.");return errors.length===0;}
  async function saveStrategy(){if(!validate())return;const canUpdateExisting=Boolean(editingStrategyId)&&editingBroker===broker;const item:Strategy={id:canUpdateExisting?editingStrategyId!:(crypto.randomUUID?.()||String(Date.now())),name:name.trim(),description,underlying,timeframe,risk,rules:rules.map(r=>({...r})),exit,legs:legs.map(l=>({...l})),updatedAt:new Date().toISOString()};setSaved(curr=>[item,...curr.filter(s=>s.id!==item.id)]);try{const result=await savedStrategyApi.save(item,broker);const savedItem=result.strategy as Strategy;setSaved(curr=>[savedItem,...curr.filter(s=>s.id!==savedItem.id)]);setEditingStrategyId(savedItem.id);setEditingBroker(broker);setNotice(`${canUpdateExisting?"Updated":"Saved"} “${savedItem.name}” in your AjAlgoHomes account under ${broker.toUpperCase()}. Strategy ID retained: ${savedItem.id}.`);}catch(error){setNotice(`Server save failed for ${broker.toUpperCase()}: ${error instanceof Error?error.message:"unknown error"}. The local draft is retained; server data was not confirmed.`);}}
  async function deleteStrategy(id:string){const previous=saved;setSaved(curr=>curr.filter(s=>s.id!==id));try{await savedStrategyApi.remove(id,broker);if(editingStrategyId===id){setEditingStrategyId(null);setEditingBroker(broker);}setNotice(`Strategy deleted from your AjAlgoHomes account under ${broker.toUpperCase()}.`);}catch(error){setSaved(previous);setNotice(`Server delete failed for ${broker.toUpperCase()}: ${error instanceof Error?error.message:"unknown error"}. The server copy was not confirmed deleted; check backend/proxy logs before retrying.`);}}
  function openStrategy(s:Strategy){setEditingStrategyId(s.id);setEditingBroker(broker);setName(s.name);setDescription(s.description||"");setUnderlying(s.underlying);setTimeframe(s.timeframe);setRisk(s.risk);setRules(s.rules.map(r=>({...r})));setExit(s.exit);setLegs(s.legs.map(l=>({...l})));setTab("builder");setNotice(`Editing “${s.name}” (${s.id}). Saving changes updates this strategy instead of creating another.`);}
  function loadTemplate(t:typeof templates[number]){setEditingStrategyId(null);setEditingBroker(broker);setName(t.name);setDescription(t.desc);setRules(t.rules.map((r,i)=>({...r,id:nextStrategyItemId()+i})));setLegs(t.category==="Options"?[{...makeLeg(nextStrategyItemId()),side:"SELL",optionType:"CE",strikeType:"OTM"},{...makeLeg(nextStrategyItemId()+1),side:"BUY",optionType:"CE",strikeType:"OTM"},{...makeLeg(nextStrategyItemId()+2),side:"SELL",optionType:"PE",strikeType:"OTM"},{...makeLeg(nextStrategyItemId()+3),side:"BUY",optionType:"PE",strikeType:"OTM"}]:[makeLeg(nextStrategyItemId())]);setTab(t.category==="Options"?"options":"builder");setNotice(`Loaded ${t.name}. Review the conditions and legs before saving.`);}
  function addIndicator(indicator:string){
    setRules(curr=>[...curr,{...makeRule(nextStrategyItemId()),left:indicator}]);
    applyIndicatorBacktestMode(indicator);
    setTab("builder");
    setNotice(
      indicator === "AJIndicator"
        ? "AJIndicator added. Backtest mode set to AJ Indicator."
        : indicator === "AJSpotSniper"
        ? "AJSpotSniper added. Backtest mode set to AJ Spot Sniper; use an option-premium historical symbol."
        : `${indicator} added. Backtest mode set to Rule Strategy.`
    );
  }
  const requestSymbol =
    feed === "aliceblue"
        ? underlying
        : symbol;
  async function runBacktest() {
    if (backtestMode === "AJ_SPOT_SNIPER") {
        const errors: string[] = [];

        const start = Date.parse(`${from}T00:00:00`);
        const end = Date.parse(`${to}T23:59:59`);

        if (!symbol.trim()) {
            errors.push("Enter an option contract historical symbol.");
        }

        if (
            !Number.isFinite(start) ||
            !Number.isFinite(end) ||
            start > end
        ) {
            errors.push("Select a valid historical date range.");
        }

        if (!underlying.trim()) {
            errors.push("Select an underlying index.");
        }

        setValidation(errors);

        if (errors.length) {
            setNotice(errors.join(" "));
            return;
        }
    } else if (backtestMode === "AJ_INDICATOR") {
        const valid = symbol.trim() !== "" && Date.parse(`${from}T00:00:00`) <= Date.parse(`${to}T23:59:59`);
        setValidation(valid ? [] : ["Enter a historical symbol and a valid date range."]);
        if (!valid) return;
    } else if (!validate()) {
        return;
    }

    setLoading(true);
	
  setNotice("Loading historical candles from selected broker…");try{const api:Record<string,string>={fyers:`/api/fyers/history?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}`,
  indstocks:`/api/indstocks/history?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}`,
  aliceblue:`/api/aliceblue/history?symbol=${encodeURIComponent(requestSymbol)}&timeframe=${encodeURIComponent(timeframe)}`,
  zerodha:`/api/zerodha/history/${encodeURIComponent(symbol)}?timeframe=${encodeURIComponent(timeframe)}`,
  yahoo:`/api/yahoo/${encodeURIComponent(symbol)}?timeframe=${encodeURIComponent(timeframe)}`};
  const res=await fetch(api[feed]||api.fyers,{credentials:"include",cache:"no-store"});
  if (!res.ok) throw new Error(`Historical-data request failed (${res.status}). Check the selected broker session and symbol format.`);
  const candles=normalizeCandles(await res.json()).filter(c=>c.time>=Date.parse(`${from}T00:00:00`)&&c.time<=Date.parse(`${to}T23:59:59`));
  if(candles.length<30)throw new Error(`Only ${candles.length} usable candles found in this date range. Select a wider range or verify the symbol.`);
  
if (backtestMode === "AJ_INDICATOR") {
    setAjReplay(null);
    const result = await runAJIndicatorReplay(
        { candles, symbol: requestSymbol, underlying, timeframe, broker: feed, capital, quantity, feePct },
        (done, total) => setNotice(`AJ Indicator replay: ${done.toLocaleString()} of ${total.toLocaleString()} candles…`)
    );
    setAjReplay(result);
    setChartTab("Chart & Signals");
    setNotice(`AJ Indicator replay completed: ${result.trades.length} trades from ${result.candles.length.toLocaleString()} historical candles (${feed}).`);
} else if (backtestMode === "AJ_SPOT_SNIPER") {
    const output = runAJSniperStrategy({
        candles,
        index: underlying
    });

    setSniperBacktest({
        candles,
        result: output.result,
        source: feed,
        index: output.index
    });

    // Keep the generic engine result separate.
    setBacktest(null);

    setChartTab("Chart & Signals");

    setNotice(
        `AJ Spot Sniper completed using ${candles.length.toLocaleString()} historical candles from ${feed}. ` +
        `${output.result.stats.trades} trades detected, ` +
        `${output.result.stats.closed} closed, ` +
        `${output.result.stats.points.toFixed(2)} closed-trade points. ` +
        `Open trade lifecycle states are preserved.`
    );
} else {
    const result = runRuleBacktest(
        candles,
        rules,
        capital,
        quantity,
        feePct,
        exit
    );

    setBacktest(result);
    setSniperBacktest(null);

    setChartTab("Chart & Signals");

    setNotice(
        `Backtest completed using ${candles.length.toLocaleString()} historical candles from ${feed}. ` +
        `Results are a simplified candle-close simulation, not options-leg P&L.`
    );
}}
  catch(e){setNotice(e instanceof Error?e.message:"Backtest failed due to an unknown error.");}finally{setLoading(false);}}
  
  const chartCandles =
    backtestMode === "AJ_SPOT_SNIPER"
        ? sniperBacktest?.candles ?? []
        : backtest?.candles ?? [];
		
return <main className="aj-work"><style>{css}</style>
    <header style={{ display: "flex", justifyContent: "flex-start", alignItems: "flex-start", gap: 18, flexWrap: "wrap", marginBottom: 12 }}>
      <div><h1 style={{ margin: "10px 0 8px", fontSize: "clamp(27px, 3vw, 38px)", letterSpacing: "-.045em", lineHeight: 1.12, fontWeight: 850 }}>Strategies &amp; Builder</h1><p style={{ margin: 0, maxWidth: 800, color: palette.muted, fontSize: 13, lineHeight: 1.7 }}>Create, configure, backtest and prepare trading strategies for Indian markets. Visual rules, multi-leg options and historical evaluation.</p></div>
      <div className="aj-market" aria-live="polite">{([{key:"nifty",label:"NIFTY"},{key:"banknifty",label:"BANKNIFTY"},{key:"sensex",label:"SENSEX"}] as const).map(({key,label})=>{const quote=findIndexQuote(key);const change=formatQuoteChange(quote);return <div className="aj-chip" key={key}><strong>{label}</strong>&nbsp; <span style={{color:quote?.available?palette.text:palette.muted}}>{formatQuotePrice(quote)}</span>{change&&<span style={{color:Number(quote?.changePercent)>=0?"#10b981":"#fb5366",marginLeft:6}}>{change}</span>}</div>})}</div>
    </header>
    <div className="aj-head" style={{alignItems:"center",marginBottom:8}}><div style={{display:"flex",alignItems:"center",gap:8}}><div className="aj-tabs" style={{margin:0}}>{([["strategies","⌂  My Strategies"],["builder","⌘  Visual Builder"],["options","◈  Options Strategy"],["templates","▤  Templates"]] as [Tab,string][]).map(([id,label])=><button key={id} className={`aj-btn ${tab===id?"active":""}`} onClick={()=>setTab(id)}>{label}</button>)}</div><span className="aj-wallet"><ChartWalletMenu broker={broker} lightTheme={!dark} paperEnabled={executionModeStatus.paperEnabled} variant="nav" /></span><ChartModeSwitches broker={broker} status={executionModeStatus} exchange="NSE" lightTheme={!dark} variant="nav" /></div><div className="aj-tabs" style={{margin:0}}><button className="aj-btn" onClick={()=>{setEditingStrategyId(null);setEditingBroker(broker);setAiOpen(true);setNotice("AI Strategy Assistant is creating a new strategy draft. Existing saved strategies will remain unchanged.");}}>✦ AI Strategy Assistant</button><button className="aj-btn primary" onClick={newStrategy}>＋ New Strategy</button><button className="aj-btn" onClick={()=>setTab("templates")}>☑ Load Template</button><button className="aj-btn" onClick={saveStrategy}>▣ Save</button><button className="aj-btn" onClick={()=>setNotice("Choose Save to store this configuration in browser-local storage.")}>⋮</button></div></div>
    {validation.length>0&&<div className="aj-notice"><strong style={{color:palette.text}}>Validation: </strong><ul style={{margin:"5px 0 0",paddingLeft:18}}>{validation.map((e,i)=><li key={i}>{e}</li>)}</ul></div>}
    {(tab==="strategies")&&<section className="aj-panel"><div className="aj-panel-head"><span>My Strategies <span className="aj-status">· {saved.length} in {broker.toUpperCase()} scope</span></span>
	<input className="aj-field" style={{width:260}} placeholder="Search strategies…" value={search} onChange={e => setSearch(e.target.value)}/>
	</div>
	<div className="aj-panel-body">{filteredSaved.length===0?<div className="aj-empty-chart"><h3>{search?"No matching strategies":"No saved strategies yet"}</h3><p>Create a strategy or start from a template. Saved configurations persist in this browser.</p><button className="aj-btn primary" onClick={newStrategy}>＋ Create Strategy</button> <button className="aj-btn" onClick={()=>setTab("templates")}>Browse templates</button></div>:<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(250px,1fr))",gap:10}}>{filteredSaved.map(s=><article className="aj-panel" key={s.id} style={{padding:13}}><strong style={{fontSize:14}}>{s.name}</strong><p className="aj-status">{s.underlying} · {s.timeframe} · {s.rules.length} conditions · {s.legs.length} legs</p><div className="aj-tabs"><button className="aj-btn" onClick={()=>openStrategy(s)}>Edit</button><button className="aj-btn" onClick={()=>openStrategy(s)}>Open</button><button className="aj-btn" onClick={()=>void deleteStrategy(s.id)}>Delete</button></div></article>)}</div>}</div></section>}
    {tab==="templates"&&<section style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(230px,1fr))",gap:10}}>{templates.map(t=><article className="aj-panel" key={t.name} style={{padding:16}}><span className="aj-status" style={{color:"#1687ff",fontWeight:800}}>{t.category.toUpperCase()}</span><h3>{t.name}</h3><p style={{color:palette.muted,lineHeight:1.6,minHeight:48}}>{t.desc}</p><button className="aj-btn primary" onClick={()=>loadTemplate(t)}>Use template →</button></article>)}</section>}
    {(tab==="builder"||tab==="options")&&<>
      <div className="aj-layout">
        <section className="aj-panel"><div className="aj-panel-head" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}><div style={{display:"flex",alignItems:"center",gap:8}}><span>▥ Indicators</span><button className="aj-btn" style={{padding:"3px 7px"}} aria-label="Collapse all indicator groups" title="Collapse all groups" onClick={()=>setCollapsedGroups(displayedIndicatorGroups.map(g=>g.group))}>−</button></div></div><input className="aj-field aj-ind-search" placeholder="⌕ Search repository indicators…" value={query} onChange={e=>setQuery(e.target.value)}/>{query.trim()&&<div><div className="aj-group-title"><span>Search results</span><span>{queryMatches.length}</span></div>{queryMatches.length?queryMatches.map(indicator=><div className="aj-ind" key={`search-${indicator}`} style={{cursor:"default"}}><span className="aj-ind-icon">⌁</span><button type="button" onClick={()=>addIndicator(indicator)} style={{flex:1,minWidth:0,textAlign:"left",border:0,background:"transparent",color:palette.text,cursor:"pointer",padding:0}}><strong>{indicator}</strong><small>{describeIndicator(indicator)}</small></button><button type="button" className="aj-btn" aria-label={favoriteIndicators.includes(indicator)?`Remove ${indicator} from favorites`:`Add ${indicator} to favorites`} title="Add to/remove from favorites" onClick={()=>toggleFavoriteIndicator(indicator)} style={{padding:"4px 7px",color:favoriteIndicators.includes(indicator)?"#fbbf24":palette.muted,borderColor:"transparent"}}>{favoriteIndicators.includes(indicator)?"★":"☆"}</button></div>):<div className="aj-panel-body aj-status">No repository indicator names match “{query}”.</div>}</div>}{displayedIndicatorGroups.map(g=><div key={g.group}><button type="button" className="aj-group-title" aria-expanded={!collapsedGroups.includes(g.group)} onClick={()=>setCollapsedGroups(curr=>curr.includes(g.group)?curr.filter(x=>x!==g.group):[...curr,g.group])} style={{cursor:"pointer",width:"100%",border:0,textAlign:"left",font:"inherit"}}><span>{g.group}</span><span>{collapsedGroups.includes(g.group)?"＋":"−"}</span></button>{!collapsedGroups.includes(g.group)&&g.items.filter(i=>!query.trim()||visibleIndicators.some(v=>v[0]===i[0])).map(i=><button className={`aj-ind ${rules.some(r=>r.left===i[0])?"selected":""}`} key={i[0]} onClick={()=>addIndicator(i[0])}><span className="aj-ind-icon">⌁</span><span><strong>{i[0]}</strong><small>{i[1]}</small></span>{g.group !== "Favourites ★" && favoriteIndicators.includes(i[0])&&<span title="Favorite" style={{color:"#fbbf24",marginLeft:"auto"}}>★</span>}</button>)}</div>)}<div className="aj-panel-body aj-status">Search the repository indicator catalogue by name. Use ☆ to save a favorite; click an indicator name to add it to the strategy rules. The historical rule engine evaluates indicators registered in the numeric Strategy Builder registry. Some repository catalogue entries are searchable but are not yet registered for backtesting.</div></section>
        <section className="aj-panel"><div className="aj-workspace-head"><div className="aj-workspace-title">▧ Strategy Builder — {underlying} Options Strategy&nbsp; <button className="aj-btn" style={{padding:"3px 6px"}} onClick={()=>setName(prompt("Strategy name",name)||name)}>✎</button></div>
		<div className="aj-mini-fields"><select
            className="aj-field"
            aria-label="Backtest mode"
            value={backtestMode}
            onChange={e => {
                const next = e.target.value as BacktestMode;
        
                setBacktestMode(next);
                setValidation([]);
        
                setNotice(
                    next === "AJ_INDICATOR"
                        ? "AJ Indicator replays historical candles through the AJ decision engine in an isolated worker."
                        : next === "AJ_SPOT_SNIPER"
                        ? "AJ Spot Sniper requires historical option-premium candles. Set the historical symbol to the actual option contract."
                        : "Rule Strategy evaluates the configured numeric indicator conditions."
                );
            }}
        >
            <option value="RULES">Rule Strategy</option>
            <option value="AJ_SPOT_SNIPER">AJ Spot Sniper</option>
            <option value="AJ_INDICATOR">AJ Indicator</option>
        </select>
		<select className="aj-field" aria-label="Timeframe" value={timeframe} onChange={e=>setTimeframe(e.target.value)}>{["1m","5m","15m","30m","1h","1d"].map(x=><option key={x}>{x}</option>)}</select><select className="aj-field" aria-label="Underlying" value={underlying} onChange={e=>{setUnderlying(e.target.value);setSymbol(e.target.value==="NIFTY"?"NSE:NIFTY50-INDEX":e.target.value==="BANKNIFTY"?"NSE:NIFTYBANK-INDEX":"NSE:FINNIFTY-INDEX")}}>{["NIFTY","BANKNIFTY","FINNIFTY","SENSEX","RELIANCE","SBIN"].map(x=><option key={x}>{x}</option>)}</select><select className="aj-field" aria-label="Expiry" value={expiry} onChange={e=>setExpiry(e.target.value)}>{["Current weekly","Next weekly","Current monthly","Next monthly"].map(x=><option key={x}>{x}</option>)}</select><button className="aj-btn" onClick={()=>{setRules([]);setNotice("Entry conditions cleared.")}}>Clear All</button></div></div>
          <div className="aj-flow"><section className="aj-flow-card"><div className="aj-flow-label">▣ Entry Conditions <span>⌄</span></div>{rules.map((r,i)=><div key={r.id}><div className="aj-rule-row"><select className="aj-field" value={r.left} onChange={e=>setRule(r.id,{left:e.target.value})}>{indicatorNames.map(x=><option key={x}>{x}</option>)}</select><input className="aj-field" aria-label="Indicator period" type="number" min="1" value={r.period} onChange={e=>setRule(r.id,{period:Math.max(1,Number(e.target.value))})}/><select className="aj-field" value={r.operator} onChange={e=>setRule(r.id,{operator:e.target.value})}>{["crosses above","crosses below","is above","is below","equals","is rising","is falling"].map(x=><option key={x}>{x}</option>)}</select><select className="aj-field" value={r.rightType==="indicator"?r.right:"Fixed value"} onChange={e=>setRule(r.id,e.target.value==="Fixed value"?{rightType:"value",right:"value"}:{rightType:"indicator",right:e.target.value})}><option>Fixed value</option>{indicatorNames.map(x=><option key={x}>{x}</option>)}</select>{r.rightType==="indicator"?<input className="aj-field" aria-label="Comparison period" type="number" min="1" value={r.rightPeriod} onChange={e=>setRule(r.id,{rightPeriod:Math.max(1,Number(e.target.value))})}/>:<input className="aj-field" aria-label="Comparison value" type="number" value={r.value} onChange={e=>setRule(r.id,{value:Number(e.target.value)})}/>}<button className="aj-btn aj-delete" style={{padding:"5px",color:"#fb5366"}} title="Remove condition" onClick={()=>setRules(curr=>curr.filter(x=>x.id!==r.id))}>♜</button></div>{i>0&&<select className="aj-field aj-rule-join" value={r.join} onChange={e=>setRule(r.id,{join:e.target.value as Rule["join"]})}><option>AND</option><option>OR</option></select>}</div>)}<button className="aj-add-row" onClick={()=>setRules(curr=>[...curr,makeRule(nextStrategyItemId())])}>＋ Add Condition</button></section>
            <section className="aj-flow-card action"><div className="aj-flow-label">▣ Entry Action</div><div className="aj-action-row"><select className="aj-field" aria-label="Action"><option>Open Position</option><option>Close Position</option></select><select className="aj-field" aria-label="Instrument segment"><option>Options</option><option>Futures</option><option>Equity</option></select><select className="aj-field" aria-label="Direction"><option>Buy</option><option>Sell</option></select><span style={{color:palette.muted}}>Lot Size</span><input className="aj-field" aria-label="Quantity" type="number" min="1" value={quantity} onChange={e=>setQuantity(Math.max(1,Number(e.target.value)))}/><button className="aj-btn" onClick={()=>setTab("options")}>Configure legs →</button></div></section>
            <section className="aj-flow-card exit"><div className="aj-flow-label">▣ Exit Conditions</div><div className="aj-rule-row" style={{gridTemplateColumns:"minmax(100px,1fr) minmax(100px,1.2fr) minmax(90px,1fr) 28px"}}><select className="aj-field" value={exit} onChange={e=>setExit(e.target.value)}><option>EMA(9) crosses below EMA(21) or stop-loss</option><option>RSI crosses above 70</option><option>Opposite entry signal</option><option>Stop-loss or target only</option></select><input className="aj-field" type="number" aria-label="Stop loss points" defaultValue={40}/><select className="aj-field" aria-label="Stop loss unit"><option>Points</option><option>Percent</option></select><button className="aj-btn" onClick={()=>setNotice("Exit controls are saved as strategy configuration. Advanced intrabar stop/target simulation is not yet enabled.")}>ⓘ</button></div><button className="aj-add-row" onClick={()=>setExit("EMA(9) crosses below EMA(21) or stop-loss")}>＋ Add Exit Condition</button></section>
          </div>
        </section>
        <aside className="aj-panel aj-settings"><div className="aj-settings-tabs">{["Strategy Settings","Options Legs","Risk & Money","Alerts"].map(x=><button key={x} className={`aj-btn ${settingsTab===x?"active":""}`} onClick={()=>setSettingsTab(x)}>{x}{x==="Options Legs"?` (${legs.length})`:""}</button>)}</div><div className="aj-settings-body">
          {settingsTab==="Strategy Settings"&&<><div className="aj-section-title">Basic Settings</div><label className="aj-label">Strategy Name<input className="aj-field" value={name} onChange={e=>setName(e.target.value)}/></label><label className="aj-label" style={{marginTop:10}}>Description<textarea className="aj-field" rows={3} value={description} onChange={e=>setDescription(e.target.value)} style={{resize:"vertical"}}/></label><div className="aj-section-title" style={{marginTop:17}}>Market &amp; Instrument</div><div className="aj-form-grid"><label className="aj-label">Underlying<select className="aj-field" value={underlying} onChange={e=>setUnderlying(e.target.value)}>{["NIFTY","BANKNIFTY","FINNIFTY","SENSEX","RELIANCE","SBIN"].map(x=><option key={x}>{x}</option>)}</select></label><label className="aj-label">Segment<select className="aj-field"><option>Options</option><option>Futures</option><option>Equity</option></select></label><div className="wide"><span className="aj-label">Product Type</span><div className="aj-toggle"><button className="active">Intraday</button><button onClick={()=>setNotice("BTST product type is currently a configuration label only.")}>BTST</button><button onClick={()=>setNotice("Positional product type is currently a configuration label only.")}>Positional</button></div></div><label className="aj-label">Lots per leg<input className="aj-field" type="number" min="1" value={quantity} onChange={e=>setQuantity(Math.max(1,Number(e.target.value)))}/></label><label className="aj-label">Risk budget (%)<input className="aj-field" type="number" min="0.1" max="100" step="0.1" value={risk} onChange={e=>setRisk(Number(e.target.value))}/></label></div><div className="aj-section-title" style={{marginTop:17}}>Backtest Period</div><div className="aj-form-grid"><label className="aj-label">From Date<input className="aj-field" type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label className="aj-label">To Date<input className="aj-field" type="date" value={to} onChange={e=>setTo(e.target.value)}/></label><label className="aj-label wide">Historical symbol/API symbol<input className="aj-field" value={symbol} onChange={e=>setSymbol(e.target.value)}/></label><label className="aj-label">Initial Capital (₹)<input className="aj-field" type="number" min="1" value={capital} onChange={e=>setCapital(Math.max(1,Number(e.target.value)))}/></label><label className="aj-label">Fee per side (%)<input className="aj-field" type="number" min="0" step="0.01" value={feePct} onChange={e=>setFeePct(Math.max(0,Number(e.target.value)))}/></label></div></>}
          {settingsTab==="Options Legs"&&<><div className="aj-section-title">Multi-leg Options Builder</div><div className="aj-notice">Legs are stored as configuration. This page does not yet load option-chain quotes, Greeks, live premium, margin or payoff from a broker.</div>{legs.map((l,i)=><div className="aj-leg" key={l.id}><div style={{display:"flex",justifyContent:"space-between",marginBottom:8}}><strong>Leg {i+1}</strong><button className="aj-btn" onClick={()=>setLegs(curr=>curr.filter(x=>x.id!==l.id))}>Remove</button></div><div className="aj-leg-grid"><label className="aj-label">Segment<select className="aj-field" value={l.segment} onChange={e=>setLeg(l.id,{segment:e.target.value as Leg["segment"]})}><option>Options</option><option>Futures</option></select></label><label className="aj-label">Expiry<select className="aj-field" value={l.expiry} onChange={e=>setLeg(l.id,{expiry:e.target.value})}>{["Current weekly","Next weekly","Current monthly","Next monthly"].map(x=><option key={x}>{x}</option>)}</select></label><label className="aj-label">Option Type<select className="aj-field" value={l.optionType} onChange={e=>setLeg(l.id,{optionType:e.target.value as Leg["optionType"]})}><option>CE</option><option>PE</option></select></label><label className="aj-label">Side<select className="aj-field" value={l.side} onChange={e=>setLeg(l.id,{side:e.target.value as Leg["side"]})}><option>BUY</option><option>SELL</option></select></label><label className="aj-label">Strike<select className="aj-field" value={l.strikeType} onChange={e=>setLeg(l.id,{strikeType:e.target.value})}>{["ATM","ITM","OTM","Custom"].map(x=><option key={x}>{x}</option>)}</select></label><label className="aj-label">Lots<input className="aj-field" type="number" min="1" value={l.lots} onChange={e=>setLeg(l.id,{lots:Math.max(1,Number(e.target.value))})}/></label>{l.strikeType==="Custom"&&<label className="aj-label wide">Strike price<input className="aj-field" type="number" value={l.strike} onChange={e=>setLeg(l.id,{strike:Number(e.target.value)})}/></label>}</div></div>)}<button className="aj-btn" onClick={()=>setLegs(curr=>[...curr,makeLeg(nextStrategyItemId())])}>＋ Add leg</button></>}
          {settingsTab==="Risk & Money"&&<><div className="aj-section-title">Risk &amp; Money Management</div><label className="aj-label">Risk budget per trade (%)<input className="aj-field" type="number" min="0.1" max="100" step="0.1" value={risk} onChange={e=>setRisk(Number(e.target.value))}/></label><label className="aj-label">Initial capital (₹)<input className="aj-field" type="number" value={capital} onChange={e=>setCapital(Number(e.target.value))}/></label><label className="aj-label">Fees per side (%)<input className="aj-field" type="number" value={feePct} onChange={e=>setFeePct(Number(e.target.value))}/></label><div className="aj-notice" style={{marginTop:12}}>Options margin, brokerage slabs, STT, exchange charges, GST, stamp duty and slippage are not calculated by this builder yet.</div></>}
          {settingsTab==="Alerts"&&<><div className="aj-section-title">Alerts &amp; Notifications</div><p className="aj-status">Configure alert intent here. Push, email, webhook and broker event delivery require notification-service wiring.</p><label className="aj-label">Alert name<input className="aj-field" placeholder="e.g. NIFTY EMA cross"/></label><label className="aj-label">Notify when<select className="aj-field"><option>Entry conditions match</option><option>Exit conditions match</option><option>Backtest completed</option></select></label><button className="aj-btn" onClick={()=>setNotice("Alert preferences are UI-only until the alert dispatcher is connected.")}>Save alert preference</button></>}
		  {backtestMode === "AJ_SPOT_SNIPER" && (
			<div className="aj-notice" style={{ marginTop: 8 }}>
				<strong>AJ Spot Sniper mode</strong>
				<p>
					Uses the original AJ Spot Sniper engine and its default settings.
					Historical candles must represent the option premium, not the spot
					index. Underlying selects the index-specific target profile.
				</p>
				<p>
					Sniper trades are evaluated independently of generic entry rules,
					options legs and generic exit conditions.
				</p>
			</div>
		)}
          <div className="aj-save-row"><div className="aj-tabs" style={{margin:0}}><button type="button" className="aj-btn" onClick={validate}>✓ Validate</button><button type="button" className="aj-btn primary" onClick={saveStrategy}>▣ Save Strategy</button></div>{notice&&<div className="aj-save-feedback" role="status" aria-live="polite">{notice}</div>}</div><button className="aj-btn" style={{width:"100%",marginTop:7}} disabled={loading} onClick={runBacktest}>{loading?"Loading historical data…":"▶ Run Backtest"}</button><div className="aj-status" style={{marginTop:8}}>No live order is sent by Save or Run Backtest.</div>
        </div></aside>
      </div>
{backtestMode === "AJ_INDICATOR" ? (
    <AJIndicatorReplayPanels result={ajReplay} tab={chartTab} onTab={setChartTab} dark={dark} capital={capital} />
) : (
<div className="aj-bottom">
    <section className="aj-panel">

        <div className="aj-chart-tabs">
            {[
                "Chart & Signals",
                "Strategy Performance",
                "Trades List",
                "Equity Curve",
                "Drawdown",
                "Monthly Analysis"
            ].map(x => (
                <button
                    key={x}
                    className={`aj-btn ${chartTab === x ? "active" : ""}`}
                    onClick={() => setChartTab(x)}
                >
                    {x}
                </button>
            ))}
        </div>

        {chartTab === "Chart & Signals" ? (
            <>
                <div style={{
                    padding: "8px 11px",
                    color: palette.muted,
                    fontSize: 10
                }}>
                    {backtestMode === "AJ_SPOT_SNIPER"
                        ? sniperBacktest
                            ? `${symbol} · ${timeframe} · ${chartCandles.length} candles · AJ Spot Sniper`
                            : `${underlying} · ${timeframe} · No Sniper historical data loaded`
                        : backtest
                            ? `${symbol} · ${timeframe} · ${chartCandles.length} candles · historical data`
                            : `${underlying} · ${timeframe} · No historical chart loaded`
                    }

                    <div style={{
                        marginTop: 5,
                        display: "flex",
                        gap: 14,
                        flexWrap: "wrap"
                    }}>
                        {backtestMode === "RULES" ? (
                            <>
                                <span style={{ color: "#36a3ff" }}>
                                    ━ EMA {rules[0]?.period || 9}
                                </span>
                                <span style={{ color: "#c084fc" }}>
                                    ━ EMA 21
                                </span>
                                {backtest && (
                                    <span>
                                        Trades: {backtest.trades.length}
                                    </span>
                                )}
                            </>
                        ) : (
                            <>
                                <span style={{ color: "#d97706" }}>
                                    ● AJ Sniper Entry
                                </span>
                                {sniperBacktest && (
                                    <span>
                                        Trades: {sniperBacktest.result.stats.trades}
                                    </span>
                                )}
                            </>
                        )}
                    </div>
                </div>

                {chartCandles.length > 0 ? (
                    <PreviewChart
                        candles={chartCandles}
                        trades={
                            backtestMode === "RULES"
                                ? backtest?.trades ?? []
                                : []
                        }
                        sniperEntries={
                            backtestMode === "AJ_SPOT_SNIPER"
                                ? (sniperBacktest?.result.trades ?? []).map(t => ({
                                    time: t.time * 1000,
                                    price: t.entry
                                }))
                                : []
                        }
                    />
                ) : (
                    <div className="aj-notice">
                        No historical chart data loaded. Configure the broker,
                        historical symbol and date range, then run the backtest.
                    </div>
                )}
            </>
        ) : chartTab === "Trades List" ? (
            <div style={{ overflowX: "auto", padding: 8 }}>

                {backtestMode === "AJ_SPOT_SNIPER" ? (
                    <>
                        <table className="aj-table">
                            <thead>
                                <tr>
                                    <th>ID</th>
                                    <th>Entry Time</th>
                                    <th>Type</th>
                                    <th>Entry</th>
                                    <th>Initial SL</th>
                                    <th>Current SL</th>
                                    <th>T1</th>
                                    <th>T2</th>
                                    <th>T3</th>
                                    <th>Exit</th>
                                    <th>Status</th>
                                </tr>
                            </thead>

                            <tbody>
                                {(sniperBacktest?.result.trades ?? [])
                                    .slice(-50)
                                    .map(t => (
                                        <tr key={t.id}>
                                            <td>{t.id}</td>

                                            <td>
                                                {new Date(
                                                    t.time * 1000
                                                ).toLocaleString()}
                                            </td>

                                            <td>
                                                {t.isReEntry ? "RE-ENTRY" : "ENTRY"}
                                            </td>

                                            <td>{t.entry.toFixed(2)}</td>
                                            <td>{t.sl0.toFixed(2)}</td>
                                            <td>{t.sl.toFixed(2)}</td>
                                            <td>{t.t1.toFixed(2)}</td>
                                            <td>{t.t2.toFixed(2)}</td>
                                            <td>{t.t3.toFixed(2)}</td>

                                            <td>
                                                {t.exit === null
                                                    ? "—"
                                                    : t.exit.toFixed(2)}
                                            </td>

                                            <td>
                                                <span style={{
                                                    color: t.exit !== null
                                                        ? "#00d6a0"
                                                        : "#d97706"
                                                }}>
                                                    {t.status}
                                                </span>
                                            </td>
                                        </tr>
                                    ))}
                            </tbody>
                        </table>

                        {!sniperBacktest && (
                            <div className="aj-empty-chart">
                                Run AJ Spot Sniper to populate its trade lifecycle.
                            </div>
                        )}
                    </>
                ) : (
                    <>
                        <table className="aj-table">
                            <thead>
                                <tr>
                                    <th>Entry</th>
                                    <th>Exit</th>
                                    <th>Entry price</th>
                                    <th>Exit price</th>
                                    <th>P&amp;L</th>
                                </tr>
                            </thead>

                            <tbody>
                                {(backtest?.trades || []).slice(-30).map((t, i) => (
                                    <tr key={i}>
                                        <td>{new Date(t.entryTime).toLocaleString()}</td>
                                        <td>{new Date(t.exitTime).toLocaleString()}</td>
                                        <td>{t.entryPrice.toFixed(2)}</td>
                                        <td>{t.exitPrice.toFixed(2)}</td>
                                        <td style={{
                                            color: t.pnl >= 0 ? "#00d6a0" : "#fb5366"
                                        }}>
                                            {money(t.pnl)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        {!backtest && (
                            <div className="aj-empty-chart">
                                Run a backtest to populate completed trades.
                            </div>
                        )}
                    </>
                )}
            </div>

        ) : chartTab === "Strategy Performance" ? (
            <div className="aj-results">
                {backtestMode === "AJ_SPOT_SNIPER" ? (
                    <>
                        <h3>AJ Spot Sniper Performance</h3>

                        {sniperBacktest ? (
                            <>
                                <p>
                                    Historical evaluation using {sniperBacktest.candles.length}
                                    {" "}candles from {sniperBacktest.source}.
                                </p>

                                <p>
                                    Total trades: {sniperBacktest.result.stats.trades}
                                </p>

                                <p>
                                    Closed trades: {sniperBacktest.result.stats.closed}
                                </p>

                                <p>
                                    Running trades: {
                                        sniperBacktest.result.trades.filter(
                                            t => t.exit === null
                                        ).length
                                    }
                                </p>

                                <p>
                                    Wins: {sniperBacktest.result.stats.wins}
                                </p>

                                <p>
                                    Closed-trade win rate: {
                                        sniperBacktest.result.stats.closed
                                            ? (
                                                sniperBacktest.result.stats.wins /
                                                sniperBacktest.result.stats.closed *
                                                100
                                            ).toFixed(2)
                                            : "0.00"
                                    }%
                                </p>

                                <p>
                                    Closed-trade points: {
                                        sniperBacktest.result.stats.points.toFixed(2)
                                    }
                                </p>
                            </>
                        ) : (
                            <p>No AJ Spot Sniper backtest has been run.</p>
                        )}
                    </>
                ) : (
                    <>
                        <h3>Backtest Summary</h3>
                        <p>
                            {backtest
                                ? `Completed on ${backtest.candles.length} historical candles from ${backtest.source}.`
                                : "No historical backtest has been run for this configuration."
                            }
                        </p>
                    </>
                )}
            </div>

        ) : chartTab === "Equity Curve" ? (
            backtestMode === "RULES" ? (
                <EquityChart equity={backtest?.equity || []} />
            ) : (
                <div className="aj-notice">
                    AJ Spot Sniper reports closed-trade price points and trade
                    lifecycle states. A capital-based equity curve is not
                    calculated because contract quantity, lot multiplier,
                    brokerage and execution costs are not part of this engine.
                </div>
            )

        ) : (
            <div className="aj-empty-chart">
                {backtestMode === "AJ_SPOT_SNIPER"
                    ? "Drawdown and monthly INR P&L are not calculated by the AJ Spot Sniper engine. Its native results report closed-trade points."
                    : backtest
                        ? `Maximum peak-to-trough drawdown: ${money(backtest.maxDrawdown)}. Monthly aggregation will be added with the analytics service.`
                        : "Drawdown and monthly analysis are available after historical evaluation; monthly aggregation is not yet implemented."
                }
            </div>
        )}
    </section>

    <section className="aj-panel">
        <div className="aj-results">

            {backtestMode === "AJ_SPOT_SNIPER" ? (
                <>
                    <h3>
                        AJ Spot Sniper
                        {sniperBacktest
                            ? " (Historical Results)"
                            : " (Awaiting Backtest)"
                        }
                    </h3>

                    {sniperBacktest ? (
                        <>
                            <div className="aj-metrics">
                                {[
                                    [
                                        "Total Trades",
                                        String(sniperBacktest.result.stats.trades)
                                    ],
                                    [
                                        "Closed Trades",
                                        String(sniperBacktest.result.stats.closed)
                                    ],
                                    [
                                        "Running Trades",
                                        String(
                                            sniperBacktest.result.trades.filter(
                                                t => t.exit === null
                                            ).length
                                        )
                                    ],
                                    [
                                        "Wins",
                                        String(sniperBacktest.result.stats.wins)
                                    ],
                                    [
                                        "Win Rate",
                                        `${
                                            sniperBacktest.result.stats.closed
                                                ? (
                                                    sniperBacktest.result.stats.wins /
                                                    sniperBacktest.result.stats.closed *
                                                    100
                                                ).toFixed(1)
                                                : "0.0"
                                        }%`
                                    ],
                                    [
                                        "Closed Points",
                                        sniperBacktest.result.stats.points.toFixed(2)
                                    ]
                                ].map(([k, v]) => (
                                    <div className="aj-metric" key={k}>
                                        <span>{k}</span>
                                        <strong>{v}</strong>
                                    </div>
                                ))}
                            </div>

                            <div className="aj-status">
                                Underlying: {sniperBacktest.index}.
                                Historical source: {sniperBacktest.source}.
                                Open trades retain their native Sniper status.
                            </div>
                        </>
                    ) : (
                        <div className="aj-status">
                            Run AJ Spot Sniper to display its native trade results.
                        </div>
                    )}
                </>
            ) : (
                <>
                    <h3>
                        Strategy Performance
                        {backtest
                            ? " (Historical Backtest Results)"
                            : " (Awaiting Backtest)"
                        }
                    </h3>

                    <div className="aj-metrics">
                        {[
                            [
                                "Total Return",
                                backtest
                                    ? `${(backtest.pnl / capital * 100).toFixed(2)}%`
                                    : "—"
                            ],
                            [
                                "Net P&L",
                                backtest ? money(backtest.pnl) : "—"
                            ],
                            [
                                "Win Rate",
                                backtest ? `${backtest.winRate.toFixed(1)}%` : "—"
                            ],
                            [
                                "Profit Factor",
                                backtest
                                    ? (
                                        Number.isFinite(backtest.profitFactor)
                                            ? backtest.profitFactor.toFixed(2)
                                            : "∞"
                                    )
                                    : "—"
                            ],
                            [
                                "Total Trades",
                                backtest ? String(backtest.trades.length) : "—"
                            ]
                        ].map(([k, v]) => (
                            <div className="aj-metric" key={k}>
                                <span>{k}</span>
                                <strong>{v}</strong>
                            </div>
                        ))}
                    </div>

                    <div className="aj-chart-tabs">
                        <button className="aj-btn active">
                            Equity Curve
                        </button>

                        <button
                            className="aj-btn"
                            onClick={() => setChartTab("Drawdown")}
                        >
                            Drawdown
                        </button>

                        <button
                            className="aj-btn"
                            onClick={() => setChartTab("Monthly Analysis")}
                        >
                            Monthly P&amp;L
                        </button>
                    </div>

                    <EquityChart equity={backtest?.equity || []} />

                    <div className="aj-status">
                        {backtest
                            ? `Equity curve from the simplified candle-close simulation. Capital: ${money(capital)}.`
                            : "The chart will use actual calculated equity after Run Backtest. No illustrative performance figures are presented as actual results."
                        }
                    </div>
                </>
            )}
        </div>
    </section>
</div>
)}
    <div className="aj-footer">
        AjAlgoHomes: Historical testing uses the selected provider endpoint and simplified candle-close fills. Live quotes, options Greeks/payoff/margin, server-side persistence, and live order execution are not connected by this page.
    </div>
    </>}
  {aiOpen && <StrategyAiAssistant onClose={()=>setAiOpen(false)} onApply={applyAiDraft} />}
  </main>;
}

