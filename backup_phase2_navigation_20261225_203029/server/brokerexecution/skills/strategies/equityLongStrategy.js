// File : server/brokerexecution/skills/strategies/equityLongStrategy.js
import path from 'node:path';
import { writeJson, readJson } from '../skillWorkspace.js';
import { runSkill } from '../skillRunner.js';
import { validateBars, assertBuyOnlyOrders, assertRiskPass } from '../skillValidation.js';

function assertMandatoryStage(stage, name) {
  if (!stage || typeof stage !== 'object' || !stage.result || typeof stage.result !== 'object') {
    throw Object.assign(new Error(`Mandatory ${name} stage returned no result.`), { httpStatus: 422, code: 'MANDATORY_STAGE_FAILED', stage: name });
  }
  const values = [stage.status, stage.result.status, stage.result.verdict, stage.result.decision]
    .filter(v => v !== undefined && v !== null).map(v => String(v).toUpperCase());
  if (stage.ok === false || stage.error || values.some(v => ['FAILED','FAIL','ERROR','BLOCKED','REJECTED','INVALID'].includes(v))) {
    throw Object.assign(new Error(`Mandatory ${name} stage did not pass.`), { httpStatus: 422, code: 'MANDATORY_STAGE_FAILED', stage: name });
  }
  return stage.result;
}
export async function generateEquityLong({ workspace, symbol, exchange, bars, config }) {
  const safeBars = validateBars(bars);
  const barsFile = path.join(workspace.inputDir, 'market-bars.json');
  await writeJson(barsFile, safeBars);
  await writeJson(path.join(workspace.inputDir, 'config.json'), config);
  await writeJson(path.join(workspace.inputDir, 'portfolio.json'), { cash: Number(config.budget) });
  const strategy = { symbol, exchange };
  const stages = [];
  const entry = await runSkill('entry', workspace, strategy, barsFile); stages.push(entry);
  const entryStatus = String(entry.result?.status || entry.result?.verdict || '').toUpperCase();
  if (!['TRIGGERED', 'ENTER', 'ENTRY'].includes(entryStatus) && entry.result?.triggered !== true) {
    return { status: 'WAITING', reason: 'India Entry skill has not confirmed a valid trigger', stages };
  }
  const exit = await runSkill('exit', workspace, strategy); stages.push(exit); assertMandatoryStage(exit, 'exit');
  const budget = await runSkill('budget', workspace, strategy); stages.push(budget); assertMandatoryStage(budget, 'budget');
  const ordersDoc = await readJson(path.join(workspace.inputDir, 'orders.json'));
  const orders = assertBuyOnlyOrders(ordersDoc);
  const risk = await runSkill('risk', workspace, strategy); stages.push(risk);
  assertRiskPass(risk.result);
  const broker = await runSkill('broker', workspace, strategy); stages.push(broker); assertMandatoryStage(broker, 'broker');
  return { status: 'PENDING_APPROVAL', entry: entry.result, exit: exit.result, budget: budget.result, orders, risk: risk.result, brokerTicket: broker.result, stages };
}

