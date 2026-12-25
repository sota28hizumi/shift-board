// 起動：node server/main.ts [--lan] [--port 8787] [--db パス] [--demo [--reset]]
import { createServer } from 'node:http';
import { existsSync, rmSync } from 'node:fs';
import { homedir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { loadStatic } from './http.ts';
import { DEMO_PIN, seedDemo } from './demo.ts';

const { values: a } = parseArgs({ options: {
  lan: { type: 'boolean', default: false },
  port: { type: 'string', default: '8787' },
  db: { type: 'string' },
  demo: { type: 'boolean', default: false },
  reset: { type: 'boolean', default: false },
} });

// 名前や希望が入るので，保存先はリポジトリや Google ドライブの同期フォルダの外にする
const home = process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share');
const dbPath = a.db ?? join(home, 'shift-board', a.demo ? 'demo.sqlite' : 'shift-board.sqlite');
if (a.reset) {
  // 本物のデータを消さないよう，消すのは決まった場所の見本だけ
  if (!a.demo || a.db) { console.error('--reset は --demo だけのときに使えます（--db とは一緒に使えません）．'); process.exit(1); }
  for (const s of ['', '-wal', '-shm']) rmSync(dbPath + s, { force: true });
}

const dist = fileURLToPath(new URL('../dist', import.meta.url));
if (!existsSync(join(dist, 'index.html'))) { console.error('画面がまだありません．先に npm run build を実行してください．'); process.exit(1); }

const db = openDb(dbPath);
if (a.demo) await seedDemo(db, Date.now());

const port = Number(a.port);
const server = createServer(createApp({ db, files: loadStatic(dist), secureCookie: process.env.SHIFT_SECURE_COOKIE === '1' }));
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `ポート ${port} は使用中です．--port で別の番号を指定してください．` : e);
  process.exit(1);
});
server.listen(port, a.lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`\nシフト希望ボード${a.demo ? '（お試し）' : ''}`);
  console.log(`  この PC から      http://localhost:${port}/`);
  if (a.lan) for (const list of Object.values(networkInterfaces())) for (const n of list ?? []) {
    if (n.family === 'IPv4' && !n.internal) console.log(`  同じ Wi-Fi から   http://${n.address}:${port}/`);
  }
  console.log(`  保存先            ${dbPath}`);
  if (a.demo) console.log(`  見本のログイン    社員 S01 ／ バイト 101〜105（暗証番号はどれも ${DEMO_PIN}）`);
  console.log('  止めるときは Ctrl+C\n');
});
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { server.close(); server.closeAllConnections(); db.close(); process.exit(0); });
