import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalizeOptionInstrument,
  chartOptionHandoff,
  filterOptionResults,
  parseDerivativeSearchQuery,
} from "../src/utils/optionSearch.ts";
import fs from "node:fs";
import path from "node:path";

// Native option symbol is present in the supplied screenshot. These fixtures
// use route field names and do not claim any live contract or token availability.
const nativeSymbol = "NIFTY26N1717350CE";
const withoutIds = (row) => {
  const copy = { ...row };
  for (const key of ["instrumentId", "instrument_id", "tokenIdentifier", "token", "instrumentToken", "instrument_token", "securityId", "security_id", "fyToken", "fy_token"]) delete copy[key];
  return copy;
};
const fixtureRows = [
  { symbol: nativeSymbol, nativeSymbol, brokerNativeId: nativeSymbol, instrumentId: nativeSymbol, tokenIdentifier: nativeSymbol, tradingSymbol: nativeSymbol, displayName: "NIFTY 50", exchange: "NSE", segment: "NFO-OPT", underlying: "NIFTY 50", expiry: "2026-11-17", strike: 17350, optionType: "CE" },
  { symbol: nativeSymbol, nativeSymbol, brokerNativeId: nativeSymbol, tradingSymbol: nativeSymbol, displayName: "NIFTY 50", exchange: "NFO", underlying: "NIFTY", expiry: "2026-11-17", strike: 17350, optionType: "CE" },
  { symbol: nativeSymbol, nativeSymbol, brokerNativeId: nativeSymbol, exchange: "NSE", underlying: "NIFTY 50", expiry: "2026-11-17", strike: 17350, optionType: "CE", tradingSymbol: nativeSymbol, displayName: "NIFTY 50" },
  { symbol: nativeSymbol, nativeSymbol, brokerNativeId: nativeSymbol, tradingSymbol: nativeSymbol, displayName: "NIFTY 50", exchange: "NFO", segment: "NFO-OPT", type: "OPTION", expiry: "2026-11-17", strike: 17350, optionType: "CE", underlying: "NIFTY" },
];

test("plain NIFTY query does not opt into broad option catalogue results", () => {
  const query = parseDerivativeSearchQuery("NIFTY", new Date("2026-11-14T00:00:00Z"));
  assert.equal(query.hasSpecificContract, false);
  assert.deepEqual(filterOptionResults(fixtureRows, query), []);
  assert.equal(parseDerivativeSearchQuery("NIFTY 50").hasSpecificContract, false);
});

test("NIFTY 25 is treated as a strike prefix, not a broad underlying query", () => {
  const query = parseDerivativeSearchQuery("NIFTY 25", new Date("2026-11-14T00:00:00Z"));
  assert.equal(query.strike, "25");
  assert.equal(query.strikeMode, "prefix");
  const matches = [
    { ...withoutIds(fixtureRows[0]), symbol: "NIFTY26N1725100CE", tradingSymbol: "NIFTY26N1725100CE", expiry: "2026-11-17", strike: 25100 },
    { ...withoutIds(fixtureRows[0]), symbol: "NIFTY26N1725100PE", tradingSymbol: "NIFTY26N1725100PE", expiry: "2026-11-17", strike: 25100, optionType: "PE" },
    { ...withoutIds(fixtureRows[0]), symbol: "NIFTY26N2425200CE", tradingSymbol: "NIFTY26N2425200CE", expiry: "2026-11-24", strike: 25200 },
    fixtureRows[0],
  ];
  const results = filterOptionResults(matches, query, new Date("2026-11-14T00:00:00Z"));
  assert.deepEqual(results.map(row => Number(row.strike)), [25100, 25100, 25200]);
  assert.deepEqual(results.map(row => row.expiry), ["2026-11-17", "2026-11-17", "2026-11-24"]);
});

test("NIFTY 25300 exact strike removes other strikes and retains both sides only when present", () => {
  const rows = [
    { ...withoutIds(fixtureRows[0]), symbol: "NIFTY26N1725300CE", tradingSymbol: "NIFTY26N1725300CE", strike: 25300, optionType: "CE" },
    { ...withoutIds(fixtureRows[1]), symbol: "NIFTY26N1725300PE", tradingSymbol: "NIFTY26N1725300PE", strike: 25300, optionType: "PE" },
    { ...withoutIds(fixtureRows[0]), symbol: "NIFTY26N1725400CE", tradingSymbol: "NIFTY26N1725400CE", strike: 25400 },
  ];
  const query = parseDerivativeSearchQuery("NIFTY 25300", new Date("2026-11-14T00:00:00Z"));
  assert.deepEqual(filterOptionResults(rows, query).map(row => row.optionType).sort(), ["CE", "PE"]);
  assert.deepEqual(filterOptionResults(rows, query).map(row => Number(row.strike)), [25300, 25300]);
});

test("expiry without year resolves against the available catalogue and exact side", () => {
  const rows = [
    { ...withoutIds(fixtureRows[0]), expiry: "2026-11-19", strike: 25400, tradingSymbol: "NIFTY19NOV2625400CE", symbol: "NIFTY19NOV2625400CE" },
    { ...withoutIds(fixtureRows[1]), expiry: "2026-11-19", strike: 25400, optionType: "PE", tradingSymbol: "NIFTY19NOV2625400PE", symbol: "NIFTY19NOV2625400PE" },
    { ...withoutIds(fixtureRows[0]), expiry: "2026-11-26", strike: 25400, tradingSymbol: "NIFTY26N2625400CE", symbol: "NIFTY26N2625400CE" },
  ];
  const q = parseDerivativeSearchQuery("NIFTY 19NOV 25400", new Date("2026-11-14T00:00:00Z"));
  assert.deepEqual(filterOptionResults(rows, q).map(row => row.optionType).sort(), ["CE", "PE"]);
  assert.deepEqual(filterOptionResults(rows, parseDerivativeSearchQuery("NIFTY 19NOV 25400 CE", new Date("2026-11-14T00:00:00Z"))).map(row => row.optionType), ["CE"]);
  assert.deepEqual(filterOptionResults(rows, parseDerivativeSearchQuery("NIFTY 19NOV 25400 PE", new Date("2026-11-14T00:00:00Z"))).map(row => row.optionType), ["PE"]);
});

test("BANKNIFTY, BFO/NFO segment mapping and unavailable exact contracts fail closed", () => {
  const bank = { ...withoutIds(fixtureRows[0]), symbol: "BANKNIFTY19NOV2656000CE", tradingSymbol: "BANKNIFTY19NOV2656000CE", underlying: "NIFTY BANK", strike: 56000, expiry: "2026-11-19", exchange: "NSE", segment: "NFO-OPT" };
  const q = parseDerivativeSearchQuery("BANKNIFTY 19NOV 56000 CE", new Date("2026-11-14T00:00:00Z"));
  assert.equal(filterOptionResults([bank], q).length, 1);
  assert.equal(filterOptionResults([bank], parseDerivativeSearchQuery("NIFTY 19NOV 25400", new Date("2026-11-14T00:00:00Z"))).length, 0);
});

test("canonical labels and native symbols survive chart handoff for all four response shapes", () => {
  for (const source of fixtureRows) {
    const row = canonicalizeOptionInstrument(source);
    assert.equal(row.displayName, "NIFTY 17NOV 17350 CE");
    assert.notEqual(row.displayName, "NIFTY 50");
    const handoff = chartOptionHandoff(row);
    assert.equal(handoff.canonical.underlying, "NIFTY");
    assert.equal(handoff.canonical.expiry, "2026-11-17");
    assert.equal(handoff.native.tradingSymbol, source.tradingSymbol);
    assert.equal(handoff.native.symbol, source.symbol);
    assert.equal(handoff.native.instrumentId, source.instrumentId);
  }
});

test("compact monthly symbol restores missing canonical fields without replacing its native symbol", () => {
  const row = canonicalizeOptionInstrument({ symbol: nativeSymbol, tradingSymbol: nativeSymbol, exchangeSegment: "NFO-OPT", instrumentId: nativeSymbol });
  assert.equal(row.underlying, "NIFTY");
  assert.equal(row.expiry, "2026-11-17");
  assert.equal(row.strike, 17350);
  assert.equal(row.optionType, "CE");
  assert.equal(row.displayName, "NIFTY 17NOV 17350 CE");
  assert.equal(row.symbol, nativeSymbol);
  assert.equal(row.instrumentId, nativeSymbol);
});

test("RELIANCE equity and plain index rows are outside option canonicalization", () => {
  const stock = { symbol: "RELIANCE", tradingSymbol: "RELIANCE-EQ", displayName: "RELIANCE INDUSTRIES LTD", exchange: "NSE", type: "EQUITY" };
  const index = { symbol: "NIFTY 50", displayName: "NIFTY 50", exchange: "NSE", type: "INDEX" };
  assert.equal(canonicalizeOptionInstrument(stock).displayName, stock.displayName);
  assert.equal(canonicalizeOptionInstrument(index).displayName, index.displayName);
});

test("selected canonical identity and broker-native symbol/IDs reach ChartWindow and option resolver", () => {
  const root = process.env.AJ_PROJECT_ROOT || process.cwd();
  const algoHome = fs.readFileSync(path.join(root, "src/pages/AlgoHome.tsx"), "utf8");
  const chart = fs.readFileSync(path.join(root, "src/components/ChartWindow.tsx"), "utf8");
  const resolver = fs.readFileSync(path.join(root, "server/feeds/OptionContractResolver.ts"), "utf8");
  assert.match(algoHome, /setSelectedInstrument\(instrument\)/);
  assert.match(algoHome, /symbol=\{[\s\S]{0,120}selectedInstrument\.symbol/);
  assert.match(algoHome, /underlying=\{selectedInstrument\.underlying\}[\s\S]{0,120}expiry=\{selectedInstrument\.expiry\}/);
  assert.match(algoHome, /instrumentId: String\(selectedInstrument\.instrumentId \|\| selectedInstrument\.tokenIdentifier/);
  assert.match(chart, /canonicalizeOptionData\([\s\S]{0,100}underlying[\s\S]{0,100}expiry[\s\S]{0,100}strike[\s\S]{0,100}optionType/);
  assert.match(resolver, /token:\s*contract\.token/);
  assert.match(resolver, /securityId:/);
  assert.match(resolver, /exactContractMatch\(candidate, canonical\)/);
});
