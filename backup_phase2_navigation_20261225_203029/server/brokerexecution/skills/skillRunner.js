// File : server/brokerexecution/skills/skillRunner.js
import { spawn } from 'node:child_process';
import path from 'node:path';
import { SKILLS } from './skillRegistry.js';

const PYTHON = process.env.AJ_TRADER_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const TIMEOUT_MS = Math.min(Math.max(Number(process.env.AJ_TRADER_SKILL_TIMEOUT_MS || 20000), 1000), 60000);
const MAX_OUTPUT = 1024 * 1024;
export function runSkill(name, workspace, strategy, extra) {
  const spec = SKILLS[name];
  if (!spec) throw new Error(`Skill is not allow-listed: ${name}`);
  const args = spec.args(workspace, strategy, extra);
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON, [spec.file, ...args], { cwd: workspace.path, shell: false, windowsHide: true, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    let stdout = '', stderr = '', settled = false;
    const finish = (err, result) => { if (settled) return; settled = true; clearTimeout(timer); err ? reject(err) : resolve(result); };
    const timer = setTimeout(() => { child.kill(); finish(Object.assign(new Error(`${name} skill timed out`), { code: 'SKILL_TIMEOUT' })); }, TIMEOUT_MS);
    child.stdout.on('data', d => { stdout += d.toString(); if (stdout.length > MAX_OUTPUT) { child.kill(); finish(Object.assign(new Error(`${name} output exceeded limit`), { code: 'SKILL_OUTPUT_LIMIT' })); } });
    child.stderr.on('data', d => { stderr += d.toString(); if (stderr.length > 32768) stderr = stderr.slice(-32768); });
    child.on('error', e => finish(e));
    child.on('close', code => {
      let parsed = null;
      try { parsed = JSON.parse(stdout.trim()); } catch {}
      if (parsed === null) return finish(Object.assign(new Error(`${name} did not return valid JSON: ${stderr.slice(-1200)}`), { code: 'SKILL_INVALID_JSON', exitCode: code }));
      if (code !== 0 && !(name === 'entry' && String(parsed.status || '').toLowerCase() !== 'triggered')) return finish(Object.assign(new Error(`${name} skill failed: ${stderr.slice(-1200) || `exit ${code}`}`), { code: 'SKILL_FAILED', exitCode: code, output: parsed }));
      finish(null, { name, exitCode: code, result: parsed, stderr: stderr.slice(-2000) });
    });
  });
}
