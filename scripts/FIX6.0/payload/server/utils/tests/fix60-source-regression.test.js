import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("Positions & Orders refresh is backgrounded and scoped", () => {
  const route = read("server/brokerexecution/livePortfolioRoutes.js");
  const page = read("src/pages/PositionsOrdersPage.tsx");
  assert.match(route, /const syncJobs = new Map/);
  assert.match(route, /router\.post\("\/sync"/);
  assert.match(route, /res\.status\(202\)\.json/);
  assert.match(route, /jobStatus\(keyOf\(c\)\)/);
  assert.match(page, /Starting background broker refresh/);
  assert.match(page, /Background refresh still running/);
  assert.doesNotMatch(page, /const timeoutMs = 45_000/);
});

test("Paper ledger reads do not await quote refresh", () => {
  const service = read("server/brokerexecution/service.js");
  const routes = read("server/brokerexecution/routes.js");
  assert.match(service, /getStoredPaperSnapshot\(/);
  assert.match(service, /queuePaperSnapshotRefresh\(/);
  assert.match(service, /Promise\.allSettled\(batch\.map/);
  assert.match(routes, /service\.getStoredPaperSnapshot/);
  assert.match(routes, /service\.queuePaperSnapshotRefresh/);
});

test("Live reconciliation retains per-resource deadlines and last-good persistence", () => {
  const service = read("server/brokerexecution/service.js");
  assert.match(service, /readWithDeadline\(read, resource/);
  assert.match(service, /Promise\.all\(resources\.map/);
  assert.match(service, /store\.updateSyncState/);
  assert.match(service, /store\.replacePositionSnapshot/);
});

test("Broker option search routes expose native contract identity", () => {
  const fyers = read("server/fyers/optionsRoute.js");
  const alice = read("server/aliceblue/optionsRoute.js");
  const indstocks = read("server/indstocks/optionsRoute.js");
  assert.match(fyers, /instrumentId:/);
  assert.match(fyers, /tokenIdentifier:/);
  assert.match(alice, /instrumentId: String\(contract\.token\)/);
  assert.match(indstocks, /instrumentId: String\(c\.securityId\)/);
});

test("AlgoHome uses broker-native identity and dedicated expiry endpoints", () => {
  const algo = read("src/pages/AlgoHome.tsx");
  const selector = read("src/components/SymbolSelector.tsx");
  assert.match(selector, /function dedupeBrokerSearchResults/);
  assert.match(algo, /FEED_OPTION_EXPIRY_ENDPOINTS/);
  assert.match(algo, /ID:\$\{nativeId\}/);
  assert.match(algo, /item\.fyToken/);
  assert.match(algo, /const aliases = new Map/);
  assert.doesNotMatch(algo, /compact\.includes\("SENSEX"\)/);
});

test("FYERS equity search returns the provider identity", () => {
  const fyers = read("server/fyers/equitySearchRoute.js");
  assert.match(fyers, /instrumentId:/);
  assert.match(fyers, /tokenIdentifier:/);
});
