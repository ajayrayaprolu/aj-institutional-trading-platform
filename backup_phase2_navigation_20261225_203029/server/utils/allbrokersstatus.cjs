#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const LOG_DIR = path.resolve(__dirname, '..', '..', '.logs');
const BROKERS = ['INDSTOCKS', 'ALICEBLUE', 'FYERS', 'ZERODHA'];
const FRESH_RECEIVE_MS = 30_000;
const RECENT_LOG_MS = 180_000;
const VERIFIED_EXCHANGE_AGE_MS = 5_000;

const NIFTY_PATTERNS = {
  INDSTOCKS: /NIDX:26000|NSE_40000001|NSE_26000|NIFTY\s*50/i,
  ALICEBLUE: /NSE\|26000|NIFTY\s*50/i,
  FYERS: /NSE:NIFTY50-INDEX|NIFTY\s*50/i,
  ZERODHA: /NIFTY\s*50|256265/i
};

const SUBSCRIPTION_EVENTS = new Set(['subscribe_requested', 'subscribe_sent']);
const TICK_EVENTS = new Set(['first_tick', 'fresh_tick_verified', 'stale_tick_detected', 'tick_sample']);
const FRAME_EVENTS = new Set(['provider_frame_sample', 'first_packet_received', ...TICK_EVENTS]);
const CONNECTED_EVENTS = new Set(['connected', 'socket_open', 'authenticated']);
const CONNECTION_ATTEMPT_EVENTS = new Set(['connection_started', 'connecting']);
const DISCONNECTED_EVENTS = new Set(['disconnected', 'socket_closed', 'connection_closed', 'closed']);
const AUTH_OK_EVENTS = new Set(['authenticated']);
const AUTH_FAIL_EVENTS = new Set(['auth_failed', 'authentication_failed', 'authentication_rejected', 'handshake_rejected', 'unauthorized', 'login_failed']);

const IMPLEMENTED_PATHS = {
  INDSTOCKS: {
    'Instrument master': 'Automatic refresh',
    'Historical candles': 'REST',
    'Live index prices': 'Price WebSocket',
    'Live F&O prices': 'Price WebSocket',
    'OI Profile': 'REST quote API (open_interest)',
    'Live orders': 'REST order API',
    'Order updates': 'Order-update WebSocket',
    'Authentication': 'Per-account scope'
  },
  ALICEBLUE: {
    'Instrument master': 'Automatic refresh',
    'Historical candles': 'REST',
    'Live index prices': 'Market WebSocket',
    'Live F&O prices': 'Market WebSocket',
    'OI Profile': 'WebSocket touchline (oi)',
    'Live orders': 'REST order API',
    'Order updates': 'Updates/Webhooks',
    'Authentication': 'Per-account scope'
  },
  FYERS: {
    'Instrument master': 'Automatic refresh',
    'Historical candles': 'REST',
    'Live index prices': 'Market WebSocket',
    'Live F&O prices': 'Market WebSocket',
    'OI Profile': 'REST option-chain data',
    'Live orders': 'REST order API',
    'Order updates': 'Updates/Webhooks',
    'Authentication': 'Per-account scope'
  },
  ZERODHA: {
    'Instrument master': 'Automatic refresh',
    'Historical candles': 'REST',
    'Live index prices': 'Price WebSocket',
    'Live F&O prices': 'REST quote API',
    'OI Profile': 'REST quote API (oi)',
    'Live orders': 'REST order API',
    'Order updates': 'Updates/Webhooks',
    'Authentication': 'Per-account scope'
  }
};

function eventTime(event) {
  for (const value of [event?.localReceiveTimestamp, event?.receivedAtIso, event?.timestamp]) {
    const time = value ? Date.parse(value) : NaN;
    if (Number.isFinite(time)) return time;
  }
  return null;
}

function newestLogFile(broker) {
  if (!fs.existsSync(LOG_DIR)) return null;
  const prefix = `AJ_MarketData_${broker}_`;
  return fs.readdirSync(LOG_DIR)
    .filter(name => name.startsWith(prefix) && name.endsWith('.jsonl'))
    .map(name => {
      const file = path.join(LOG_DIR, name);
      try {
        const stat = fs.statSync(file);
        return stat.size > 0 ? { file, modified: stat.mtimeMs } : null;
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.modified - a.modified)[0]?.file ?? null;
}

function readEvents(file) {
  if (!file) return [];
  return fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(row => row?.type === 'event' && eventTime(row) !== null)
    .sort((a, b) => eventTime(a) - eventTime(b));
}

function newestScopeEvents(events) {
  const scopes = new Map();
  for (const event of events) {
    const key = `${event.scopeType ?? 'unknown'}:${event.scopeId ?? 'unknown'}`;
    const records = scopes.get(key) ?? [];
    records.push(event);
    scopes.set(key, records);
  }
  return [...scopes.values()]
    .sort((a, b) => eventTime(b.at(-1)) - eventTime(a.at(-1)))[0] ?? [];
}

function eventText(event) {
  return JSON.stringify(event);
}

function isNiftyEvent(broker, event) {
  return NIFTY_PATTERNS[broker].test(eventText(event));
}

function validPrice(event) {
  const price = Number(event?.ltp ?? event?.lastPrice ?? event?.price);
  return Number.isFinite(price) && price > 0;
}

function summaryTickTimestamp(event) {
  if (event.lastTickAt && Number.isFinite(Date.parse(event.lastTickAt))) return event.lastTickAt;
  const age = Number(event.lastTickAgeMs);
  const summaryTime = eventTime(event);
  if (!Number.isFinite(age) || age < 0 || summaryTime === null) return null;
  return new Date(summaryTime - age).toISOString();
}

function asSummaryTick(event, name) {
  const tickAt = summaryTickTimestamp(event);
  return tickAt ? { ...event, timestamp: tickAt, localReceiveTimestamp: tickAt, event: name } : null;
}

function latestValidTick(events, predicate) {
  const ticks = events.filter(event => TICK_EVENTS.has(event.event) && predicate(event) && validPrice(event));
  const fromSummaries = events
    .filter(event => event.event === 'health_summary' && predicate(event))
    .map(event => asSummaryTick(event, 'health_summary_last_tick'))
    .filter(Boolean);
  return [...ticks, ...fromSummaries]
    .filter(validPrice)
    .sort((a, b) => eventTime(a) - eventTime(b))
    .at(-1) ?? null;
}

function latestTickActivity(events, predicate) {
  const ticks = events.filter(event => TICK_EVENTS.has(event.event) && predicate(event));
  const fromSummaries = events
    .filter(event => event.event === 'health_summary' && predicate(event))
    .map(event => asSummaryTick(event, 'health_summary_last_tick'))
    .filter(Boolean);
  return [...ticks, ...fromSummaries]
    .sort((a, b) => eventTime(a) - eventTime(b))
    .at(-1) ?? null;
}

function isVerifiedTick(t) {
  return t.event === 'fresh_tick_verified' || t.freshness === 'verified' ||
    (t.exchangeTimestampAgeMs != null && Number.isFinite(Number(t.exchangeTimestampAgeMs)) &&
      Math.abs(Number(t.exchangeTimestampAgeMs)) <= VERIFIED_EXCHANGE_AGE_MS);
}

function formatTime(time) {
  return time === null ? '—' : new Date(time).toISOString().replace('T', ' ').replace('.000Z', 'Z');
}

function formatAge(ageMs) {
  if (ageMs === null || !Number.isFinite(ageMs)) return '—';
  const seconds = Math.max(0, Math.floor(ageMs / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

function latestFrameEvidence(events) {
  const frames = events.filter(event => FRAME_EVENTS.has(event.event));
  const summaries = events
    .filter(event => event.event === 'health_summary' && (event.lastTickAt || Number(event.ticksReceived) > 0))
    .map(event => {
      const tick = asSummaryTick(event, 'health_summary_tick_evidence');
      return tick ?? { ...event, localReceiveTimestamp: event.timestamp, event: 'health_summary_tick_evidence' };
    });
  return [...frames, ...summaries]
    .sort((a, b) => eventTime(a) - eventTime(b))
    .at(-1) ?? null;
}

function subscriptionIdentities(event) {
  const values = [
    event.subscription, event.symbol, event.token, event.instrumentToken,
    ...(Array.isArray(event.instruments) ? event.instruments : []),
    ...(Array.isArray(event.tokens) ? event.tokens : [])
  ];
  return [...new Set(values.filter(value => value !== undefined && value !== null).map(String))];
}

function subscriptionDetails(broker, events) {
  const subscriptions = events.filter(event => SUBSCRIPTION_EVENTS.has(event.event));
  const distinct = new Set();
  for (const event of subscriptions) {
    for (const identity of subscriptionIdentities(event)) distinct.add(identity);
  }
  const nifty = subscriptions.filter(event => isNiftyEvent(broker, event));
  const sentNifty = nifty.filter(event => event.event === 'subscribe_sent').at(-1);
  const loggedNifty = sentNifty ?? nifty.at(-1);
  const isSent = Boolean(sentNifty);
  const instrument = loggedNifty
    ? subscriptionIdentities(loggedNifty).join(', ') || 'logged'
    : 'Not recorded';
  let mapping;
  if (!loggedNifty) mapping = 'NOT VERIFIED';
  else if (!isSent) mapping = `Requested only (${instrument})`;
  else if (broker === 'ALICEBLUE' && /NSE\|26000/i.test(instrument)) mapping = `Logged NSE|26000 (${instrument})`;
  else if (broker === 'FYERS' && /NSE:NIFTY50-INDEX/i.test(instrument)) mapping = `Logged NSE:NIFTY50-INDEX (${instrument})`;
  else if (broker === 'ZERODHA' && /256265/.test(instrument)) mapping = `Logged token 256265 (${instrument})`;
  else if (broker === 'INDSTOCKS' && /NIDX:26000/i.test(instrument)) mapping = `Logged NIDX:26000; mapping NOT VERIFIED`;
  else mapping = `Logged ${instrument}; mapping NOT VERIFIED`;
  return {
    count: distinct.size ? `${distinct.size} unique logged` : subscriptions.length ? 'Events logged; IDs missing' : 'Not recorded',
    nifty: loggedNifty ? `${isSent ? 'Sent' : 'Requested'}: ${instrument}` : 'Not recorded',
    mapping
  };
}

function connectionStatus(events, now) {
  const state = events.filter(event => CONNECTED_EVENTS.has(event.event) || DISCONNECTED_EVENTS.has(event.event)).at(-1);
  if (!state) {
    const attempt = events.filter(event => CONNECTION_ATTEMPT_EVENTS.has(event.event)).at(-1);
    return attempt ? `Attempt logged (${attempt.event}; no open event)` : 'Not recorded';
  }
  const age = Math.max(0, now - eventTime(events.at(-1))); // whole-log age: a long-lived socket has an old 'connected' line
  const value = CONNECTED_EVENTS.has(state.event) ? 'Connected (last logged)' : 'Disconnected (last logged)';
  return age > RECENT_LOG_MS ? `Stale telemetry (${value}; ${formatAge(age)} old)` : value;
}

function authenticationStatus(events) {
  const state = events.filter(event => AUTH_OK_EVENTS.has(event.event) || AUTH_FAIL_EVENTS.has(event.event)).at(-1);
  if (!state) return 'Not recorded';
  return AUTH_FAIL_EVENTS.has(state.event) ? `NO (${state.event})` : 'YES (logged)';
}

function masterStatus() {
  return { count: 'NOT LOGGED', timestamp: 'NOT LOGGED' };
}

function resolveUnderlyingIndex(underlyingName) {
  const upper = (underlyingName ?? "").trim().toUpperCase();
  if (["NIFTY 50", "NIFTY50", "NIFTY"].includes(upper)) return "NIFTY";
  if (["NIFTY BANK", "BANK NIFTY", "NIFTYBANK", "BANKNIFTY", "NIFTY BANK INDEX"].includes(upper)) return "BANKNIFTY";
  if (["BSE SENSEX", "SENSEX 30", "SENSEX"].includes(upper)) return "SENSEX";
  return null;
}

function analyzeBroker(broker, now) {
  const file = newestLogFile(broker);
  const events = newestScopeEvents(readEvents(file));
  if (!events.length) {
    return {
      broker,
      master: masterStatus(),
      websocket: file ? 'No valid events' : 'No log file',
      authentication: 'Not recorded',
      subscriptions: 'Not recorded',
      lastFrame: '—',
      lastTick: '—',
      tickAge: '—',
      niftySubscription: 'Not recorded',
      mapping: 'NOT VERIFIED',
      liveNifty: 'NOT VERIFIED',
      underlyingIndex: null
    };
  }

  const latestLogAge = Math.max(0, now - eventTime(events.at(-1)));
  const subscriptions = subscriptionDetails(broker, events);
  const activityTick = latestTickActivity(events, event => isNiftyEvent(broker, event));
  const niftyTick = latestValidTick(events, event => isNiftyEvent(broker, event));
  const latestFrame = latestFrameEvidence(events);
  const tickTime = activityTick ? eventTime(activityTick) : niftyTick ? eventTime(niftyTick) : null;
  const tickAgeMs = tickTime === null ? null : Math.max(0, now - tickTime);
  const validTickTime = niftyTick ? eventTime(niftyTick) : null;
  const validTickAgeMs = validTickTime === null ? null : Math.max(0, now - validTickTime);
  const verifiedTick = latestValidTick(events, event => isNiftyEvent(broker, event) && isVerifiedTick(event));
  const sourceFresh = Boolean(verifiedTick) && (now - eventTime(verifiedTick)) <= RECENT_LOG_MS;
  const subscriptionLog = events.filter(event => SUBSCRIPTION_EVENTS.has(event.event)).at(-1);
  const hasLatestSubscription = Boolean(subscriptionLog && eventTime(subscriptionLog) > (tickTime ?? 0));

  // Determine which underlying index is represented in the logged events
  let underlyingIndex = null;
  if (niftyTick) {
    underlyingIndex = resolveUnderlyingIndex(niftyTick.underlying ?? niftyTick.root ?? niftyTick.symbol ?? "");
  }
  if (!underlyingIndex) {
    // Fallback: inspect any event text for index keywords
    for (const event of events) {
      const txt = eventText(event).toUpperCase();
      if (txt.includes("BANKNIFTY") || txt.includes("BANK NIFTY")) { underlyingIndex = "BANKNIFTY"; break; }
      if (txt.includes("SENSEX")) { underlyingIndex = "SENSEX"; break; }
      if (txt.includes("NIFTY 50") || txt.includes("NIFTY50") || txt.includes("NIFTY")) { underlyingIndex = "NIFTY"; break; }
    }
  }

  let liveUnderlying;
  if (activityTick && tickAgeMs <= FRESH_RECEIVE_MS && sourceFresh) {
    liveUnderlying = `YES (received <=30s; exchange time verified) [${underlyingIndex || "unknown"}]`;
  } else if (latestLogAge > RECENT_LOG_MS) {
    liveUnderlying = 'NOT VERIFIED (stale telemetry)';
  } else if (hasLatestSubscription && (!activityTick || validTickAgeMs === null || validTickAgeMs > FRESH_RECEIVE_MS)) {
    liveUnderlying = `NO (subscribed, no fresh ${underlyingIndex || "NIFTY"} tick)`;
  } else if (!activityTick && subscriptions.nifty !== 'Not recorded') {
    liveUnderlying = `NO (no ${underlyingIndex || "NIFTY"} tick evidence logged)`;
  } else if (activityTick && tickAgeMs > FRESH_RECEIVE_MS) {
    liveUnderlying = `NO (last ${underlyingIndex || "NIFTY"} tick evidence ${formatAge(tickAgeMs)} old)`;
  } else if (activityTick) {
    liveUnderlying = 'NOT VERIFIED (exchange timestamp unavailable/stale)';
  } else {
    liveUnderlying = 'NOT VERIFIED (no index subscription evidence)';
  }

  const underlyingLabels = { NIFTY: "NIFTY", BANKNIFTY: "BANKNIFTY", SENSEX: "SENSEX" };
  const underlyingKey = underlyingIndex && underlyingLabels[underlyingIndex] ? underlyingLabels[underlyingIndex] : (underlyingIndex || "NIFTY");

  return {
    broker,
    master: masterStatus(),
    websocket: connectionStatus(events, now),
    authentication: authenticationStatus(events),
    subscriptions: subscriptions.count,
    lastFrame: latestFrame ? `${formatTime(eventTime(latestFrame))} (${latestFrame.event})` : 'Not recorded',
    lastTick: niftyTick ? formatTime(validTickTime) : 'Not recorded',
    tickAge: formatAge(validTickAgeMs),
    niftySubscription: subscriptions.nifty,
    mapping: subscriptions.mapping,
    liveNifty: liveUnderlying,
    underlyingIndex
  };
}

function printTable(title, rows) {
  console.log(`\n${title}`);
  console.table(rows);
}

function nowMs() {
  const forced = Date.parse(process.env.AJ_NOW || '');   // AJ_NOW=<ISO time> replays a captured moment (testing only)
  return Number.isFinite(forced) ? forced : Date.now();
}

function main() {
  const now = nowMs();
  const report = BROKERS.map(broker => analyzeBroker(broker, now));
  const diagnostics = report.map(row => {
    const underlyingKey = row.underlyingIndex || "NIFTY";
    const underlyingLabels = { NIFTY: "NIFTY", BANKNIFTY: "BANKNIFTY", SENSEX: "SENSEX" };
    const displayUnderlying = underlyingLabels[underlyingKey] || underlyingKey;

    // OI Profile available when ANY underlying has fresh tick evidence
    // Check all three: NIFTY, BANKNIFTY, SENSEX
    const hasFreshNifty = row.liveNifty.includes('YES (received <=30s; exchange time verified)');
    // We need to determine which index is which from the liveNifty string
    // Since liveNifty now includes the index name, extract it
    let oiProfileOk = false;
    if (row.liveNifty.includes('YES (received <=30s; exchange time verified)')) {
      // Check if the verified tick is for NIFTY, BANKNIFTY, or SENSEX
      const verifiedIdx = row.liveNifty.match(/\[([A-Z]+)\]/);
      const indexInBrackets = verifiedIdx ? verifiedIdx[1] : "NIFTY";
      oiProfileOk = ["NIFTY", "BANKNIFTY", "SENSEX"].includes(indexInBrackets);
    }

    const candleAggregatorOk = hasFreshNifty; // Candle aggregator follows same freshness rule
    return {
      Broker: row.broker,
      'Master count': row.master.count,
      'Master timestamp': row.master.timestamp,
      'WebSocket state (log)': row.websocket,
      Authenticated: row.authentication,
      'Subscriptions (unique logged)': row.subscriptions,
      'Last frame evidence (UTC)': row.lastFrame,
      'Last valid NIFTY tick (UTC)': row.lastTick,
      'NIFTY tick age': row.tickAge,
      'NIFTY subscription logged': row.niftySubscription,
      'Exchange / token evidence': row.mapping,
      'Live NIFTY verdict': row.liveNifty,
      'Underlying Index': displayUnderlying,
      'OI Profile (authenticated)': 'see OI PROFILE CHECK below',
      'Candle aggregator': candleAggregatorOk ? 'VERIFIED (fresh tick evidence)' : 'NOT VERIFIED (no fresh NIFTY tick)'
    };
  });

  console.log('ALL BROKERS STATUS REPORT');
  console.log(`Generated: ${new Date(now).toISOString()}`);
  console.log(`Log source: ${LOG_DIR}`);
  printTable('PRODUCTION DIAGNOSTICS (LATEST ACCOUNT-SCOPED LOG EVIDENCE)', diagnostics);

  const functions = [
    'Instrument master', 'Historical candles', 'Live index prices', 'Live F&O prices',
    'OI Profile', 'Live orders', 'Order updates', 'Authentication'
  ];
  printTable('IMPLEMENTATION PATHS (NOT LIVE-PROBED)', functions.map(name => ({
    Functionality: name,
    INDSTOCKS: IMPLEMENTED_PATHS.INDSTOCKS[name],
    ALICEBLUE: IMPLEMENTED_PATHS.ALICEBLUE[name],
    FYERS: IMPLEMENTED_PATHS.FYERS[name],
    ZERODHA: IMPLEMENTED_PATHS.ZERODHA[name]
  })));

  console.log('\nEvidence limits: the runtime table reads local logs only; it does not call authenticated broker APIs.');
  console.log('Subscription counts are unique IDs observed in the selected scope, not a guaranteed active subscription count.');
  console.log('Frame time is the latest logged frame/tick evidence, not a packet-by-packet socket capture. Master and candle-aggregator health are not present in these logs.');
  console.log('Implementation paths for IndStocks and AliceBlue reproduce the supplied matrix; they are not proof that each feature currently works.');
  console.log('NIFTY YES requires a matching priced tick received within 30 seconds and a verified exchange timestamp within 5 seconds. All times are UTC.');
}


//======================================================================
// PART 2 - every broker x every index, market hours, live OI probe
//======================================================================
const http = require('node:http');
const https = require('node:https');

const ROOT = path.resolve(__dirname, '..', '..');
const INDICES = ['NIFTY', 'BANKNIFTY', 'SENSEX'];
const GOOD_TICK_EVENTS = new Set(['first_tick', 'fresh_tick_verified', 'tick_sample']);

// How each broker names an index inside its log lines (name or token). Best-effort text matching.
const INDEX_PATTERNS = {
  NIFTY: NIFTY_PATTERNS,
  BANKNIFTY: {
    INDSTOCKS: /NIDX:26009(?!\d)|BANK\s*NIFTY|NIFTY\s*BANK|NIFTYBANK/i,
    ALICEBLUE: /NSE\|26009(?!\d)|BANK\s*NIFTY|NIFTY\s*BANK|NIFTYBANK/i,
    FYERS: /NSE:NIFTYBANK-INDEX|BANK\s*NIFTY|NIFTY\s*BANK/i,
    ZERODHA: /(?<!\d)260105(?!\d)|BANK\s*NIFTY|NIFTY\s*BANK/i
  },
  SENSEX: {
    INDSTOCKS: /SENSEX/i,
    ALICEBLUE: /BSE\|1(?!\d)|SENSEX/i,
    FYERS: /BSE:SENSEX-INDEX|SENSEX/i,
    ZERODHA: /SENSEX/i
  }
};
// option / future contracts also contain the index name (BANKNIFTY26DEC58000CE): never count those as the index
const CONTRACT_TEXT = /\d(?:CE|PE)\b|OPTIDX|OPTSTK|\bFUT(?:IDX|STK)?\b/i;

function isIndexEvent(broker, index, event) {
  const text = eventText(event);
  return INDEX_PATTERNS[index][broker].test(text) && !CONTRACT_TEXT.test(text);
}

//--------------------------------------------------
// market hours (NSE/BSE cash + index: Mon-Fri 09:15-15:30 IST; exchange holidays are not known to this script)
//--------------------------------------------------
function marketState(now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(now)).map(p => [p.type, p.value]));
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  const weekday = !['Sat', 'Sun'].includes(parts.weekday);
  const open = weekday && minutes >= 9 * 60 + 15 && minutes < 15 * 60 + 30;
  return { open, label: `${parts.weekday} ${parts.hour}:${parts.minute} IST - market ${open ? 'OPEN' : 'CLOSED'}` };
}

//--------------------------------------------------
// feed status for one broker x one index, from the log
//--------------------------------------------------
function indexFeed(broker, index, events, now, marketOpen) {
  const subs = events.filter(e => SUBSCRIPTION_EVENTS.has(e.event) && isIndexEvent(broker, index, e));
  const sent = subs.some(e => e.event === 'subscribe_sent');
  const forIndex = events.filter(e => isIndexEvent(broker, index, e));
  const good = forIndex.filter(e => GOOD_TICK_EVENTS.has(e.event));
  const last = good.at(-1) ?? null;
  const lastPriced = good.filter(validPrice).at(-1) ?? null;
  const stale = forIndex.filter(e => e.event === 'stale_tick_detected').at(-1) ?? null;
  const verified = good.filter(isVerifiedTick).at(-1) ?? null;
  const ageMs = last ? Math.max(0, now - eventTime(last)) : null;
  const spot = lastPriced ? Number(lastPriced.ltp ?? lastPriced.lastPrice ?? lastPriced.price) : null;
  const spotAgeMs = lastPriced ? Math.max(0, now - eventTime(lastPriced)) : null;

  let status; let level;
  if (!last) {
    if (!marketOpen) { status = 'MARKET CLOSED'; level = 'ok'; }
    else if (sent) { status = 'FAIL: subscribed, no ticks'; level = 'fail'; }
    else if (subs.length) { status = 'FAIL: requested, never sent'; level = 'fail'; }
    else { status = 'FAIL: never subscribed'; level = 'fail'; }
  } else if (!marketOpen) {
    status = `CLOSED (last tick ${formatAge(ageMs)} ago)`; level = 'ok';
  } else if (ageMs <= FRESH_RECEIVE_MS) {
    const vAge = verified ? now - eventTime(verified) : null;
    status = vAge !== null && vAge <= RECENT_LOG_MS ? 'LIVE' : 'LIVE (exchange time unverified)';
    level = 'ok';
  } else if (stale && eventTime(stale) >= eventTime(last)) {
    status = `FAIL: feed reports stale (${formatAge(ageMs)})`; level = 'fail';
  } else {
    status = `FAIL: last tick ${formatAge(ageMs)} ago`; level = 'fail';
  }
  return { status, level, spot, spotAgeMs };
}

//--------------------------------------------------
// live OI probe: the server's own /api/oi-profile/check (needs a login)
//--------------------------------------------------
function getArg(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function request(base, pathAndQuery, headers) {
  return new Promise(resolve => {
    const url = new URL(pathAndQuery, base);
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(url, { headers, timeout: 70_000, rejectUnauthorized: false }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body, base }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ error: 'timeout' }); });
    req.on('error', error => resolve({ error: error.code || error.message }));
  });
}

async function findServer() {
  const port = getArg('--port') || process.env.PORT || '3001';
  const candidates = process.env.AJ_BASE_URL
    ? [process.env.AJ_BASE_URL]
    : [`http://127.0.0.1:${port}`, `https://127.0.0.1:${port}`, 'https://localhost:443'];
  for (const base of candidates) {
    const probe = await request(base, '/api/oi-profile/check?underlying=NIFTY&strikes=1&format=json', {});
    if (!probe.error) return { base, first: probe };
  }
  return null;
}

async function probeOi(spots) {
  const result = { state: 'NOT CHECKED', detail: '', byIndex: {} };
  const server = await findServer();
  if (!server) { result.detail = 'server not reachable (not running, or another port: add --port <n> or set AJ_BASE_URL)'; return result; }
  const headers = {};
  if (process.env.AJ_COOKIE) headers.Cookie = process.env.AJ_COOKIE;
  if (process.env.AJ_AUTH) headers.Authorization = process.env.AJ_AUTH;

  for (const index of INDICES) {
    const spot = spots[index];
    const query = `/api/oi-profile/check?underlying=${index}&strikes=10&format=json${spot ? `&spot=${Math.round(spot)}` : ''}`;
    const res = await request(server.base, query, headers);
    if (res.error) { result.byIndex[index] = { error: `no answer (${res.error})` }; continue; }
    if ([401, 403].includes(res.status) || (res.status >= 300 && res.status < 400)) {
      result.state = 'LOGIN REQUIRED'; result.detail = `server answered ${server.base} but the check needs a logged-in session`; return result;
    }
    if (res.status === 404) {
      result.state = 'ROUTE MISSING'; result.detail = 'server has no /api/oi-profile/check: run node .\\server\\utils\\apply-oi-check.cjs, then restart the server'; return result;
    }
    let json;
    try { json = JSON.parse(res.body); } catch { result.byIndex[index] = { error: `HTTP ${res.status}, not JSON` }; continue; }
    result.byIndex[index] = json;
    result.state = 'CHECKED';
  }
  return result;
}

//--------------------------------------------------
// offline: which index spellings the OI code accepts, and which indices each provider supports
//--------------------------------------------------
async function oiCodeSelfTest() {
  const out = { names: null, support: {}, note: '' };
  const common = path.join(ROOT, 'server', 'oiProfile', 'common.js');
  if (fs.existsSync(common)) {
    try {
      const { canonicalIndexUnderlying } = await import(require('node:url').pathToFileURL(common).href);
      const forms = {
        NIFTY: ['NIFTY', 'NIFTY 50', 'NSE:NIFTY50-INDEX', 'NIFTY50-INDEX'],
        BANKNIFTY: ['BANKNIFTY', 'NIFTY BANK', 'NIFTYBANK', 'NSE:NIFTYBANK-INDEX', 'NIFTYBANK-INDEX'],
        SENSEX: ['SENSEX', 'BSE SENSEX', 'BSE:SENSEX', 'BSE:SENSEX-INDEX', 'SENSEX-INDEX']
      };
      out.names = {};
      for (const [index, list] of Object.entries(forms)) {
        out.names[index] = list.map(name => ({ name, ok: canonicalIndexUnderlying(name) === index }));
      }
    } catch (error) { out.note = `could not load common.js: ${error.message}`; }
  } else out.note = 'server/oiProfile/common.js not found';

  const read = file => { try { return fs.readFileSync(path.join(ROOT, 'server', 'oiProfile', file), 'utf8'); } catch { return ''; } };
  const list = (text, re) => { const m = text.match(re); return m ? [...m[1].matchAll(/"([A-Z]+)"/g)].map(x => x[1]) : null; };
  out.support.INDSTOCKS = list(read('indstocksOi.js'), /SUPPORTED_UNDERLYINGS\s*=\s*\[([^\]]*)\]/);
  out.support.ALICEBLUE = list(read('aliceblueOi.js'), /SUPPORTED_UNDERLYINGS\s*=\s*\[([^\]]*)\]/);
  const z = read('zerodhaOi.js').match(/INDEX_QUOTE_SYMBOL\s*=\s*\{([\s\S]*?)\};/);
  out.support.ZERODHA = z ? [...z[1].matchAll(/^\s*([A-Z]+):/gm)].map(x => x[1]) : null;
  out.support.FYERS = null; // server/fyers/optionChain.js is not inspected
  return out;
}

function oiCell(entry) {
  if (!entry) return 'NOT CHECKED';
  if (entry.error && !entry.ok) return `FAIL: ${String(entry.error).replace(/^[A-Z_]+:\s*/, m => m).slice(0, 70)}`;
  return `OK (${entry.strikesWithOi}/${entry.strikes} strikes${entry.oiChangeAvailable ? '' : ', no OI change'})`;
}

async function extraSections(now) {
  const market = marketState(now);
  const eventsByBroker = Object.fromEntries(BROKERS.map(b => [b, newestScopeEvents(readEvents(newestLogFile(b)))]));
  const feed = {};
  for (const b of BROKERS) for (const i of INDICES) feed[`${b}|${i}`] = indexFeed(b, i, eventsByBroker[b], now, market.open);

  console.log(`\nMARKET: ${market.label}   (exchange holidays are not known to this script)`);
  printTable('FEED STATUS BY BROKER AND INDEX (from logs)', BROKERS.map(b => ({
    Broker: b,
    ...Object.fromEntries(INDICES.map(i => [i, feed[`${b}|${i}`].status]))
  })));

  // spot per index: freshest priced tick any broker logged (used so the OI check does not need Fyers/Zerodha to supply it)
  const spots = {};
  for (const i of INDICES) {
    const best = BROKERS.map(b => feed[`${b}|${i}`]).filter(f => f.spot && f.spotAgeMs <= 15 * 60_000).sort((a, b) => a.spotAgeMs - b.spotAgeMs)[0];
    if (best) spots[i] = best.spot;
  }

  const oi = await probeOi(spots);
  console.log('\nOI PROFILE CHECK (calls the server, the same providers the chart uses)');
  if (oi.state !== 'CHECKED') {
    console.log(`  ${oi.state}: ${oi.detail}`);
    console.log('  Open each address below in your browser while logged in to the app (it shows one table per index), and paste the text back:');
    for (const i of INDICES) {
      console.log(`    /api/oi-profile/check?underlying=${i}&strikes=10${spots[i] ? `&spot=${Math.round(spots[i])}` : '&spot=<current index price>'}`);
    }
    console.log('  To make this script run it by itself, set AJ_COOKIE (or AJ_AUTH) to a logged-in session, then run it again.');
  } else {
    for (const i of INDICES) {
      const r = oi.byIndex[i];
      if (!r || r.error) { console.log(`  ${i}: ${r?.error ?? 'no result'}`); continue; }
      const cross = r.crossCheck ? `${r.crossCheck.verdict}${r.crossCheck.strike ? ` at strike ${r.crossCheck.strike}` : ''}` : 'needs two brokers with OI';
      console.log(`  ${i}: ${r.verdict}; cross-check ${cross}`);
    }
  }

  const test = await oiCodeSelfTest();
  console.log('\nOI CODE SELF-TEST (offline)');
  if (test.note) console.log(`  ${test.note}`);
  if (test.names) {
    for (const [index, items] of Object.entries(test.names)) {
      const bad = items.filter(x => !x.ok).map(x => x.name);
      console.log(`  ${index}: accepted ${items.filter(x => x.ok).map(x => x.name).join(', ') || 'none'}${bad.length ? `  |  REJECTED ${bad.join(', ')}` : ''}`);
    }
    console.log('  A rejected spelling means every broker answers UNSUPPORTED_UNDERLYING if the chart sends that spelling.');
  }
  for (const b of BROKERS) {
    const sup = test.support[b];
    const text = sup ? sup.join(', ') : 'not inspected';
    const missing = sup ? INDICES.filter(i => !sup.includes(i)) : [];
    console.log(`  ${b} OI code supports: ${text}${missing.length ? `  |  NOT SUPPORTED: ${missing.join(', ')}` : ''}`);
  }

  // summary
  const rows = BROKERS.map(b => {
    const row = { Broker: b, WebSocket: connectionStatus(eventsByBroker[b], now) };
    let attention = false; let partial = false;
    for (const i of INDICES) {
      const f = feed[`${b}|${i}`];
      row[`${i} feed`] = f.level === 'ok' ? f.status.split(' (')[0] : 'FAIL';
      if (f.level === 'fail') attention = true;
    }
    for (const i of INDICES) {
      const entry = oi.state === 'CHECKED' ? oi.byIndex[i]?.brokers?.find(x => x.broker === b.toLowerCase()) : null;
      row[`${i} OI`] = entry ? (entry.ok ? 'OK' : 'FAIL') : 'NOT CHECKED';
      if (entry && !entry.ok) attention = true;
      if (!entry) partial = true;
    }
    row.Overall = attention ? 'ATTENTION' : partial ? 'FEEDS OK, OI NOT CHECKED' : 'ALL OK';
    return row;
  });
  printTable('SUMMARY', rows);
  if (oi.state === 'CHECKED') {
    console.log('\nOI DETAIL');
    for (const i of INDICES) {
      for (const entry of oi.byIndex[i]?.brokers ?? []) {
        console.log(`  ${i.padEnd(9)} ${entry.broker.padEnd(10)} ${entry.ok ? oiCell(entry) : `FAIL: ${entry.error}`}`);
      }
    }
  }
  if (rows.some(r => r.Overall === 'ATTENTION')) process.exitCode = 1;

  console.log('\nWhat this report can and cannot prove: it checks the logs and the same server calls the chart makes. It cannot see the chart itself; if the OI check is OK for a broker and index but the chart is blank, the problem is in the chart code, not the data.');
  console.log('BANKNIFTY / SENSEX feed detection matches index names and tokens in log text; contracts (…CE/PE/FUT) are ignored. health_summary lines are not used for these two indices.');
}

(async () => {
  try {
    main();
    await extraSections(nowMs());
  } catch (error) {
    console.error(`Could not generate broker status report: ${error.message}`);
    process.exitCode = 1;
  }
})();
