//====================================
// File : server/strategyBots/store.js
//=====================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createFileStore(file = path.join(__dirname, '..', 'strategyBots', 'strategy-bots.json')) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { bots: {}, state: {} }; } };
  const write = (db) => { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, file); };
  return {
    async listBots() { return Object.values(read().bots); },
    async getBot(id) { return read().bots[id] || null; },
    async saveBot(bot) { const db = read(); db.bots[bot.id] = bot; write(db); return bot; },
    async deleteBot(id) { const db = read(); delete db.bots[id]; delete db.state[id]; write(db); },
    async getState(id) { return read().state[id] || null; },
    async saveState(id, st) { const db = read(); db.state[id] = st; write(db); },
  };
}
export { createFileStore };