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
    'OI Profile': 'REST option-chain data',
    'Live orders': 'REST order API',
    'Order updates': 'Order-update WebSocket',
    'Authentication': 'Per-account scope'
  },
  ALICEBLUE: {
    'Instrument master': 'Automatic refresh',
    'Historical candles': 'REST',
    'Live index prices': 'Market WebSocket',
    'Live F&O prices': 'Market WebSocket',
    'OI Profile': 'REST option-chain data',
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
  const age = Math.max(0, now - eventTime(state));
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
      liveNifty: 'NOT VERIFIED'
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
  const exchangeAge = niftyTick ? Number(niftyTick.exchangeTimestampAgeMs) : NaN;
  const sourceFresh = niftyTick && (
    niftyTick.event === 'fresh_tick_verified' ||
    niftyTick.freshness === 'verified' ||
    (Number.isFinite(exchangeAge) && Math.abs(exchangeAge) <= VERIFIED_EXCHANGE_AGE_MS)
  );
  const subscriptionLog = events.filter(event => SUBSCRIPTION_EVENTS.has(event.event)).at(-1);
  const hasLatestSubscription = Boolean(subscriptionLog && eventTime(subscriptionLog) > (tickTime ?? 0));

  let liveNifty;
  if (activityTick && tickAgeMs <= FRESH_RECEIVE_MS && sourceFresh) {
    liveNifty = 'YES (received <=30s; exchange time verified)';
  } else if (latestLogAge > RECENT_LOG_MS) {
    liveNifty = 'NOT VERIFIED (stale telemetry)';
  } else if (hasLatestSubscription && (!activityTick || validTickAgeMs === null || validTickAgeMs > FRESH_RECEIVE_MS)) {
    liveNifty = 'NO (subscribed, no fresh NIFTY tick)';
  } else if (!activityTick && subscriptions.nifty !== 'Not recorded') {
    liveNifty = 'NO (no NIFTY tick evidence logged)';
  } else if (activityTick && tickAgeMs > FRESH_RECEIVE_MS) {
    liveNifty = `NO (last NIFTY tick evidence ${formatAge(tickAgeMs)} old)`;
  } else if (activityTick) {
    liveNifty = 'NOT VERIFIED (exchange timestamp unavailable/stale)';
  } else {
    liveNifty = 'NOT VERIFIED (no index subscription evidence)';
  }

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
    liveNifty
  };
}

function printTable(title, rows) {
  console.log(`\n${title}`);
  console.table(rows);
}

function main() {
  const now = Date.now();
  const report = BROKERS.map(broker => analyzeBroker(broker, now));
  const diagnostics = report.map(row => ({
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
    'OI Profile (authenticated)': 'NOT CHECKED (logged-in session required)',
    'Candle aggregator': 'NOT VERIFIED'
  }));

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
    FYERS: 'NOT ASSESSED',
    ZERODHA: 'NOT ASSESSED'
  })));

  console.log('\nEvidence limits: the runtime table reads local logs only; it does not call authenticated broker APIs.');
  console.log('Subscription counts are unique IDs observed in the selected scope, not a guaranteed active subscription count.');
  console.log('Frame time is the latest logged frame/tick evidence, not a packet-by-packet socket capture. Master and candle-aggregator health are not present in these logs.');
  console.log('Implementation paths for IndStocks and AliceBlue reproduce the supplied matrix; they are not proof that each feature currently works.');
  console.log('NIFTY YES requires a matching priced tick received within 30 seconds and a verified exchange timestamp within 5 seconds. All times are UTC.');
}

try {
  main();
} catch (error) {
  console.error(`Could not generate broker status report: ${error.message}`);
  process.exitCode = 1;
}
