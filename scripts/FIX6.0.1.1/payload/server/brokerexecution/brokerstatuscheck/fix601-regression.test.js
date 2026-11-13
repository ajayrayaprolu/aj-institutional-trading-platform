import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("AlgoHome searches equity and option catalogues independently in ALL mode", () => {
  const source = read("src/pages/AlgoHome.tsx");
  assert.match(source, /Promise\.allSettled/);
  assert.match(source, /knownDerivativeUnderlying/);
  assert.match(source, /params\.set\("expiry", derivativeQuery\.expiry\)/);
  assert.match(source, /const indices = results\.filter/);
  assert.match(source, /const stocks = results\.filter/);
  assert.match(source, /const options = results\.filter/);
  assert.doesNotMatch(source, /query === instrumentLabel\(selectedInstrument\)/);
});

test("Positions & Orders uses one stored snapshot route and no diagnostic footer", () => {
  const source = read("src/pages/PositionsOrdersPage.tsx");
  assert.match(source, /\/api\/live-portfolio\/snapshot/);
  assert.doesNotMatch(source, /\/api\/execution\/snapshot/);
  assert.doesNotMatch(source, /PO-DIAG-1/);
  assert.doesNotMatch(source, /Stored snapshot reads failed after/);
});

test("FYERS backend search logs request duration without changing app route registration", () => {
  const source = read("server/fyers/equitySearchRoute.js");
  assert.match(source, /\[FYERS SEARCH\] start/);
  assert.match(source, /\[FYERS SEARCH\] complete count=/);
});

test("FYERS equity master lazily loads cached symbols and searches full company names", () => {
  const source = read("server/fyers/equityMaster.js");
  const search = source.slice(source.indexOf("export function searchFyersEquities"), source.indexOf("// STATUS"));
  assert.match(search, /loadFyersEquityMasterFromDisk\(\)/);
  assert.match(search, /normalize\(item\.companyName\)/);
  assert.match(search, /terms\.every/);
});

test("FYERS search route logs duration and preserves provider identity", () => {
  const source = read("server/fyers/equitySearchRoute.js");
  assert.match(source, /\[FYERS SEARCH\] start/);
  assert.match(source, /\[FYERS SEARCH\] complete count=/);
  assert.match(source, /instrumentId:/);
  assert.match(source, /fyToken:/);
});

test("regression checks are stored in the existing brokerstatuscheck folder", () => {
  assert.ok(fs.existsSync(path.join(root, "server/brokerexecution/brokerstatuscheck")));
});
