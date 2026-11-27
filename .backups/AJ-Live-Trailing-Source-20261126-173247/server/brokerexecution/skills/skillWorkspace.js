// File : server/brokerexecution/skills/skillWorkspace.js
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export async function createSkillWorkspace(root, scope) {
  const id = crypto.randomUUID();
  const base = path.resolve(root, String(scope.tenantId), String(scope.userId), String(scope.accountKey), id);
  await fs.mkdir(path.join(base, 'trader-in', 'state'), { recursive: true });
  return { id, path: base, inputDir: path.join(base, 'trader-in'), stateDir: path.join(base, 'trader-in', 'state') };
}
export async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
  await fs.rename(tmp, file);
}
export async function readJson(file) { return JSON.parse(await fs.readFile(file, 'utf8')); }
