import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.env.AJ_PROJECT_ROOT || process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("shared option search filters exact and prefix queries without fallback", () => {
  const s = read("src/pages/AlgoHome.tsx");
  const search = read("src/utils/optionSearch.ts");
  assert.match(s, /filterOptionResults/);
  assert.match(s, /parseOptionSearchQuery/);
  assert.match(s, /shouldSearchOptions =\s*searchCategory === "F&O" \|\|\s*hasSpecificContract/);
  assert.match(search, /strikeMode === "prefix"/);
  assert.match(search, /Number\(row\.strike\) !== Number\(query\.strike\)/);
  assert.match(search, /date !== targetExpiry/);
  assert.match(search, /actualExchange !== wantedExchange/);
  assert.match(search, /NIFTY 50/);
});

test("option resolver selects exact broker-native contracts only", () => {
  const s = read("server/feeds/OptionContractResolver.ts");
  assert.match(s, /function exactContractMatch/);
  assert.match(s, /matches\.find\(\(candidate: any\) => exactContractMatch/);
  assert.match(s, /canonicalDate/);
});

test("portfolio forced sync is still subject to account cooldown", () => {
  const s = read("server/brokerexecution/livePortfolioRoutes.js");
  assert.match(s, /FORCE_SYNC_COOLDOWN_MS/);
  assert.match(s, /cooldownActive \|\| \(!force && fresh\)/);
  assert.match(s, /lastSyncAttemptAt\.set\(key, now\)/);
});

test("Paper display snapshot is local ledger read; quote worker is separate and bounded", () => {
  const s = read("server/brokerexecution/service.js");
  assert.match(s, /getPaperSnapshot\(broker/);
  assert.match(s, /refreshPaperSnapshot\(broker/);
  assert.match(s, /this\.refreshPaperSnapshot\(name/);
  assert.match(s, /AJ_PAPER_REFRESH_INTERVAL_MS/);
});

test("verification cache defaults to ten minutes and WS count log is change-only", () => {
  const r = read("server/brokerexecution/readonlyBrokerRoutes.js");
  const i = read("server/index.js");
  assert.match(r, /10 \* 60_000/);
  assert.doesNotMatch(r, /\[ALICEBLUE SCOPE CHECK\]/);
  assert.match(i, /if \(total !== __wsLastTotal\)/);
});

test("Paper and proposal UI polling are reduced to 60 seconds", () => {
  const a = read("src/pages/AlgoHome.tsx");
  const p = read("src/pages/PositionsOrdersPage.tsx");
  assert.match(a, /setTimeout\(refreshPaper, 60_000\)/);
  assert.match(a, /setTimeout\(refresh, 60_000\)/);
  assert.match(p, /setTimeout\(poll, 60_000\)/);
});
