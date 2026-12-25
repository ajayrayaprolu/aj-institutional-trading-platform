//======================================
// File : server/strategyBots/engine.js
//======================================
'use strict';
// Pure decision logic: time gate, entry signal, sizing, exit management. No I/O.
import { avg, ema, rsi, highest, lowest, crossUp, crossDn } from './indicators.js';

const hm = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
const tfMinutes = (tf) => ({ '1m': 1, '3m': 3, '5m': 5, '15m': 15 }[tf] || 5);
const dayKey = (t) => new Date(t + 19800000).toISOString().slice(0, 10); // IST day
const tick = (x) => Math.round(x * 20) / 20; // 0.05 tick

function ist(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return { dow: p.weekday, date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

// -> 'weekend' | 'closed' | 'manage_only' | 'ok' | 'force_close'
function timeGate(bot, now = new Date(), isHoliday) {
  const t = ist(now);
  if (t.dow === 'Sat' || t.dow === 'Sun') return 'weekend';
  if (isHoliday && isHoliday(t.date)) return 'closed';
  if (t.min < hm('09:15') || t.min >= hm('15:30')) return 'closed';
  if (t.min >= hm(bot.time.forceClose)) return 'force_close';
  if (t.min < hm(bot.time.start) || t.min >= hm(bot.time.end)) return 'manage_only';
  return 'ok';
}

// candles: CLOSED candles only, oldest -> newest, [{t(ms),o,h,l,c,v}]
// -> { side: 'CE' | 'PE' | null, reason }
function evaluateSignal(bot, candles) {
  const none = (reason) => ({ side: null, reason });
  const n = candles.length;
  if (n < 60) return none('warming up');
  const i = n - 1, p = bot.params;
  const c = candles.map((x) => x.c), h = candles.map((x) => x.h), l = candles.map((x) => x.l), v = candles.map((x) => x.v);
  const rs = rsi(c, 14)[i];

  switch (bot.kind) {
    case 'ma_cross': {
      const f = ema(c, p.fast), s = ema(c, p.slow);
      if (crossUp(f, s, i) && (!p.rsiFilter || rs >= p.rsiBull)) return { side: 'CE', reason: `EMA${p.fast} crossed above EMA${p.slow}` };
      if (crossDn(f, s, i) && (!p.rsiFilter || rs <= p.rsiBear)) return { side: 'PE', reason: `EMA${p.fast} crossed below EMA${p.slow}` };
      return none('no crossover');
    }
    case 'momentum': {
      const f = ema(c, p.emaFast)[i], s = ema(c, p.emaSlow)[i];
      if (f > s && rs >= p.rsiBull && c[i] > highest(h, p.lookback, i)) return { side: 'CE', reason: `Momentum up: RSI ${rs.toFixed(0)}, ${p.lookback}-bar high broken` };
      if (f < s && rs <= p.rsiBear && c[i] < lowest(l, p.lookback, i)) return { side: 'PE', reason: `Momentum down: RSI ${rs.toFixed(0)}, ${p.lookback}-bar low broken` };
      return none('no momentum break');
    }
    case 'breakout': {
      const day = candles.filter((x) => dayKey(x.t) === dayKey(candles[i].t));
      const orBars = Math.ceil(p.orMinutes / tfMinutes(bot.timeframe));
      if (day.length <= orBars) return none('inside opening range');
      const or = day.slice(0, orBars);
      const orH = Math.max(...or.map((x) => x.h)), orL = Math.min(...or.map((x) => x.l));
      const va = avg(v.slice(-21, -1));
      const vOk = va === 0 || v[i] >= p.rvolMin * va; // index feeds often have no volume
      if (c[i] > orH && c[i - 1] <= orH && vOk) return { side: 'CE', reason: `Broke opening-range high ${orH}` };
      if (c[i] < orL && c[i - 1] >= orL && vOk) return { side: 'PE', reason: `Broke opening-range low ${orL}` };
      return none('no ORB break');
    }
    case 'stock_option': {
      const f = ema(c, p.fast), s = ema(c, p.slow);
      const va = avg(v.slice(-21, -1));
      if (va > 0 && v[i] < p.rvolMin * va) return none('volume below RVOL filter');
      if (crossUp(f, s, i)) return { side: 'CE', reason: `EMA${p.fast}/${p.slow} up-cross with volume` };
      if (crossDn(f, s, i)) return { side: 'PE', reason: `EMA${p.fast}/${p.slow} down-cross with volume` };
      return none('no crossover');
    }
    default: return none(`unknown kind ${bot.kind}`);
  }
}

// Sizing + levels on OPTION premium. -> null if no premium, {skip} if rejected
function buildEntry(bot, premium, lotSize) {
  const r = bot.risk, x = bot.exit;
  if (!(premium > 0)) return null;
  if (premium < r.minPremium || premium > r.maxPremium) return { skip: `premium ${premium} outside ${r.minPremium}-${r.maxPremium}` };
  const sl = tick(premium * (1 - x.slPct / 100));
  const R = premium - sl;
  if (!(R > 0)) return { skip: 'zero risk distance' };
  const riskPerLot = R * lotSize;
  let lots = r.lots > 0 ? r.lots : Math.floor(r.maxRiskInr / riskPerLot);
  lots = Math.min(lots, r.maxLots);
  if (lots < 1) return { skip: `1 lot risks Rs ${riskPerLot.toFixed(0)} > max Rs ${r.maxRiskInr}` };
  if (riskPerLot * lots > r.maxRiskInr) return { skip: `risk Rs ${(riskPerLot * lots).toFixed(0)} > max Rs ${r.maxRiskInr}` };
  return { entry: premium, sl, R, lots, lotSize };
}

// -> actions: EXIT | PARTIAL{lots} | MOVE_SL{sl}. Mutates pos.peak only.
function managePosition(pos, ltp, bot) {
  const x = bot.exit, acts = [];
  pos.peak = Math.max(pos.peak || pos.entry, ltp);
  if (ltp <= pos.sl) return [{ type: 'EXIT', reason: pos.sl >= pos.entry ? 'Trailing/BE SL hit' : 'Initial SL hit' }];
  const r = (ltp - pos.entry) / pos.R;
  if (x.targetR > 0 && r >= x.targetR) return [{ type: 'EXIT', reason: `Target ${x.targetR}R` }];
  if (!pos.partialDone && x.partialFraction > 0 && r >= x.partialTriggerR && pos.lotsRemaining > 1) {
    acts.push({ type: 'PARTIAL', lots: Math.min(pos.lotsRemaining - 1, Math.max(1, Math.floor(pos.lotsTotal * x.partialFraction))) });
  }
  let sl = pos.sl;
  if (r >= x.breakevenTriggerR) sl = Math.max(sl, pos.entry);
  if (x.trailR > 0 && r >= x.breakevenTriggerR) sl = Math.max(sl, pos.peak - x.trailR * pos.R);
  sl = tick(sl);
  if (sl > pos.sl) acts.push({ type: 'MOVE_SL', sl });
  return acts;
}

export { ist, hm, tfMinutes, timeGate, evaluateSignal, buildEntry, managePosition };
