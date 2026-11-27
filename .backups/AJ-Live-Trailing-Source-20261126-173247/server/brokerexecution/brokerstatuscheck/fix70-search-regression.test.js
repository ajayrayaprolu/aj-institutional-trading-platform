// File : server/brokerexecution/brokerstatuscheck/fix70-search-regression.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sortFyersEquityMatches } from "../../fyers/equitySearchRanking.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

const algo = read("src/pages/AlgoHome.tsx");
const master = read("server/fyers/equityMaster.js");
const equityRoute = read("server/fyers/equitySearchRoute.js");
const optionsRoute = read("server/fyers/optionsRoute.js");
const positions = read("src/pages/PositionsOrdersPage.tsx");
const portfolio = read("server/brokerexecution/livePortfolioRoutes.js");

test("plain known-index queries search both the index master and option catalogue", () => {
  assert.match(algo, /searchCategory === "ALL" && \(hasSpecificContract \|\| derivativeQuery\.knownDerivativeUnderlying\)/);
  assert.match(algo, /knownDerivativeUnderlying/);
});

test("explicit option queries retain equity/index lookup as well as option lookup in ALL mode", () => {
  assert.match(algo, /const shouldSearchSymbols = searchCategory !== "F&O"/);
  assert.match(algo, /q: hasSpecificContract && derivativeQuery\.underlying \? derivativeQuery\.underlying : query/);
  assert.match(algo, /Promise\.allSettled\(requests\)/);
});

test("one catalogue failure does not discard successful results from the other catalogue", () => {
  assert.match(algo, /if \(instruments\.length === 0 && failures\.length > 0\)/);
  assert.match(algo, /Partial catalogue response/);
  assert.match(algo, /setSearchResults\(results\.slice\(0, 80\)\)/);
});

test("canonical index and option identities deduplicate provider aliases without using token IDs as display identity", () => {
  assert.match(algo, /INDEX\|\$\{canonicalIndex\.root\}/);
  assert.match(algo, /\|OPT\|\$\{compactKey\(item\.underlying\)\}/);
  assert.doesNotMatch(algo, /ID:\$\{nativeId\}/);
});

test("FYERS equity search carries underlying identity and ranks it ahead of company-name matches", () => {
  assert.match(equityRoute, /underlyingSymbol:\s*item\.symbol/);
  assert.match(algo, /item\.underlyingSymbol \|\| item\.underlying \|\| item\.symbol/);
  assert.match(master, /sortFyersEquityMatches\(combined, text\)/);
});

test("RELIANCE equity outranks Reliance funds for partial and full queries", () => {
  const rows = [
    { symbol: "BSE_536249", symbolTicker: "BSE:536249", companyName: "RELIANCE FIXED HORIZON FUND XX" },
    { symbol: "RELIANCE", symbolTicker: "NSE:RELIANCE-EQ", companyName: "RELIANCE INDUSTRIES LTD" },
    { symbol: "BSE_536068", symbolTicker: "BSE:536068", companyName: "RELIANCE FIXED HORIZON FUND XX" },
  ];
  for (const query of ["relianc", "reliance", "RELIANCE"]) {
    assert.equal(sortFyersEquityMatches(rows, query)[0].companyName, "RELIANCE INDUSTRIES LTD");
  }
});


test("typed option expiry is parsed separately from the strike and sent to the option route", () => {
  assert.match(algo, /const expiryTokenPattern/);
  assert.match(algo, /optionParams\.set\("expiry", derivativeQuery\.expiry\)/);
  assert.match(algo, /optionParams\.set\("strike", derivativeQuery\.strike\)/);
  assert.match(algo, /optionParams\.set\("type", derivativeQuery\.optionType\)/);
});

test("FYERS equity and option routes emit request duration diagnostics", () => {
  assert.match(equityRoute, /\[FYERS SEARCH HTTP\] START/);
  assert.match(equityRoute, /\[FYERS SEARCH HTTP\] FINISH/);
  assert.match(optionsRoute, /\[FYERS SEARCH HTTP\] START/);
  assert.match(optionsRoute, /\[FYERS SEARCH HTTP\] FINISH/);
});

test("Positions & Orders uses one persisted snapshot endpoint and has no diagnostic build label", () => {
  assert.match(positions, /\/api\/live-portfolio\/snapshot\?broker=/);
  assert.doesNotMatch(positions, /\/api\/execution\/snapshot\?broker=/);
  assert.doesNotMatch(positions, /PO-DIAG-1|const \[diag, setDiag\]/);
});

test("portfolio snapshot and sync requests log backend duration and status", () => {
  assert.match(portfolio, /\[LIVE PORTFOLIO HTTP\] START GET \/snapshot/);
  assert.match(portfolio, /\[LIVE PORTFOLIO HTTP\] FINISH GET \/snapshot/);
  assert.match(portfolio, /\[LIVE PORTFOLIO HTTP\] START POST \/sync/);
  assert.match(portfolio, /\[LIVE PORTFOLIO HTTP\] FINISH POST \/sync/);
});
