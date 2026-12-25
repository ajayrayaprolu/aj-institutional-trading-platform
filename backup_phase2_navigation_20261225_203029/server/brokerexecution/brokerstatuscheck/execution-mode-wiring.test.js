// File : server/brokerexecution/brokerstatuscheck/execution-mode-wiring.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../..");
const frontend = fs.readFileSync(path.join(root, "src", "pages", "AjAlgoHomes.tsx"), "utf8");
const routes = fs.readFileSync(path.join(root, "server", "brokerexecution", "routes.js"), "utf8");
const gateStore = fs.readFileSync(path.join(root, "server", "brokerexecution", "executionGateStore.js"), "utf8");

test("AlgoHome loads and persists both mode switches through the scoped server gate", () => {
  assert.match(frontend, /\/api\/execution\/gate\?broker=.*mode=quick/);
  assert.match(frontend, /\/api\/execution\/gate\?broker=.*mode=paper/);
  assert.match(frontend, /JSON\.stringify\(\{ broker, mode, enabled: requested \}\)/);
  assert.match(frontend, /const safeQuick = quick === true && paper !== true/);
  assert.match(frontend, /const safePaper = paper === true && quick !== true/);
  assert.match(frontend, /Both modes are OFF until the saved account mode is verified/);
  assert.match(frontend, /const BROKER_ACCOUNT_REFRESH_MS = 120_000/);
  assert.match(frontend, /setInterval\(\(\) => void refreshStatus\(\), 120000\)/);
  assert.match(frontend, /setTimeout\(pollSnapshot, 30000\)/);
});

test("server gate delegates to the transactional mutually-exclusive SQLite store", () => {
  assert.match(routes, /createExecutionGateStore\(\)/);
  assert.match(routes, /gateStore\.write\(scope, broker, mode, enabled\)/);
  assert.match(gateStore, /const otherMode = selectedMode === "quick" \? "paper" : "quick"/);
  assert.match(gateStore, /handle\.transaction\(\(\) => \{/);
  assert.match(gateStore, /PRIMARY KEY \(tenant_id, user_id, broker, mode\)/);
  assert.match(gateStore, /if \(quickEnabled && paperEnabled\)/);
});

test("all order mutations require the selected persisted mode gate", () => {
  const postOrder = routes.slice(routes.indexOf('router.post("/orders"'), routes.indexOf('router.post("/orders/:orderId/cancel"'));
  const cancelOrder = routes.slice(routes.indexOf('router.post("/orders/:orderId/cancel"'), routes.indexOf('router.patch("/orders/:orderId"'));
  const modifyOrder = routes.slice(routes.indexOf('router.patch("/orders/:orderId"'));
  assert.match(postOrder, /readGate\(req\.executionScope,broker,mode\)/);
  assert.match(cancelOrder, /readGate\(req\.executionScope,broker,mode\)/);
  assert.match(modifyOrder, /readGate\(req\.executionScope,broker,mode\)/);
});
