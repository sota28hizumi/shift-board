import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.ts';
import { openDb } from '../db.ts';

export const T0 = Date.parse('2026-12-25T18:00:00+09:00');
export const PID = '2027-01-H2';
export const DAY = 24 * 60 * 60 * 1000;
export const PIN = { boss: '739201', a: '482910', b: '593027' };

export interface Res { status: number; body: any; headers: Headers }

/** Cookie を持つ1人分のブラウザの代わり */
export class Client {
  base: string;
  cookie = '';
  constructor(base: string) { this.base = base; }
  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
    const r = await fetch(this.base + path, {
      method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers },
    });
    const set = r.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await r.text();
    let json: unknown = text;
    try { json = JSON.parse(text); } catch { /* 画面や 404 は文字のまま */ }
    return { status: r.status, body: json, headers: r.headers };
  }
  get(p: string) { return this.send('GET', p); }
  post(p: string, b: unknown = {}) { return this.send('POST', p, b); }
  put(p: string, b: unknown) { return this.send('PUT', p, b); }
  login(id: string, pin: string) { return this.post('/api/login', { id, pin }); }
}

export async function start() {
  const db = openDb(':memory:');
  const clock = { now: T0 };
  const files = new Map([['/', { type: 'text/html', body: Buffer.from('<head></head>') }]]);
  const server: Server = createServer(createApp({ db, files, now: () => clock.now }));
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  return { db, clock, base, client: () => new Client(base), stop: () => { server.closeAllConnections(); server.close(); db.close(); } };
}

/** 社員1人とバイト2人がそろい，受付が始まっている状態 */
export async function shop() {
  const s = await start();
  const boss = s.client(), a = s.client(), b = s.client();
  await boss.post('/api/setup', { id: 'S01', name: '見本 店長', pin: PIN.boss });
  for (const [c, id, name, pin] of [[a, '101', '青木 はる', PIN.a], [b, '102', '石田 そら', PIN.b]] as const) {
    const made = await boss.post('/api/members', { id, name });
    await c.login(id, made.body.pin);
    await c.post('/api/pin', { current: made.body.pin, next: pin });
  }
  await boss.put('/api/periods/' + PID, { deadline: T0 + 5 * DAY });
  return { ...s, boss, a, b };
}
