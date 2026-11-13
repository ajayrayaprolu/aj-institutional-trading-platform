import path from 'node:path';
const ROOT = path.resolve(process.cwd(), 'server', 'brokerexecution', 'skills');
export const SKILLS = Object.freeze({
  entry: { file: path.join(ROOT, 'india-entry', 'entry.py'), args: (w, s, bars) => ['check', s.symbol, '--kite-bars', bars, '--no-fetch', '--json', '--write', path.join(w.inputDir, 'entry.json')] },
  exit: { file: path.join(ROOT, 'india-exit', 'exit.py'), args: (w, s) => ['plan', '--from', path.join(w.inputDir, 'entry.json'), '--symbol', s.symbol, '--exchange', s.exchange, '--side', 'buy', '--no-fetch', '--json', '--write', path.join(w.inputDir, 'plan.json')] },
  budget: { file: path.join(ROOT, 'india-budget', 'size.py'), args: (w) => ['--plan', path.join(w.inputDir, 'plan.json'), '--config', path.join(w.inputDir, 'config.json'), '--portfolio', path.join(w.inputDir, 'portfolio.json'), '--write', path.join(w.inputDir, 'orders.json'), '--json'] },
  risk: { file: path.join(ROOT, 'india-risk', 'check.py'), args: (w) => ['--orders', path.join(w.inputDir, 'orders.json'), '--config', path.join(w.inputDir, 'config.json'), '--portfolio', path.join(w.inputDir, 'portfolio.json'), '--out', path.join(w.stateDir, 'risk.json'), '--json'] },
  broker: { file: path.join(ROOT, 'india-broker', 'ticket.py'), args: (w) => ['show', '--orders', path.join(w.inputDir, 'orders.json'), '--config', path.join(w.inputDir, 'config.json'), '--risk', path.join(w.stateDir, 'risk.json'), '--state', path.join(w.stateDir, 'broker.json'), '--json'] }
});
export function skillRoot() { return ROOT; }
