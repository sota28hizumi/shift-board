import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, PIN, shop, start } from './helpers.ts';
import { WINDOW_MS } from '../auth.ts';

test('最初の社員は1回だけ作れる．プロキシ越しや別のホスト名からは作れない', async () => {
  const s = await start();
  const c = s.client(), body = { id: 'S01', name: '見本 店長', pin: PIN.boss };
  assert.equal((await c.get('/api/session')).body.setup, 'here');
  assert.equal((await c.send('POST', '/api/setup', body, { 'X-Forwarded-For': '192.168.0.9' })).status, 403);
  assert.equal((await c.post('/api/setup', { ...body, pin: '123456' })).status, 400, '連番は使えない');
  assert.equal((await c.post('/api/setup', { ...body, id: 'constructor' })).status, 400);
  assert.equal((await c.post('/api/setup', body)).status, 200);
  assert.equal((await s.client().post('/api/setup', { ...body, id: 'S02' })).status, 409);
  assert.equal((await c.get('/api/session')).body.member.role, 'manager');
  s.stop();
});

test('暗証番号とログインの印は，そのままの形では保存しない', async () => {
  const s = await shop();
  const dump = JSON.stringify([
    s.db.prepare('SELECT * FROM members').all(), s.db.prepare('SELECT * FROM sessions').all()]);
  for (const pin of Object.values(PIN)) assert.ok(!dump.includes(pin));
  assert.ok(!dump.includes(s.a.cookie.split('=')[1]));
  const hashes = s.db.prepare('SELECT pin_hash FROM members').all().map(r => r.pin_hash as string);
  assert.ok(hashes.every(h => h.startsWith('scrypt$')));
  const r = await s.client().login('101', PIN.a);
  assert.match(r.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict/);
  s.stop();
});

test('ID が無いときも暗証番号違いと同じ返事をする', async () => {
  const s = await shop();
  const x = await s.client().login('101', '000111'), y = await s.client().login('999', '000111');
  assert.equal(x.status, 401);
  assert.deepEqual([x.status, x.body], [y.status, y.body]);
  s.stop();
});

test('5回間違えると正しい暗証番号でも入れず，15分後か再発行で入れる', async () => {
  const s = await shop();
  // 同時に送っても5回までしか照合しない
  const rs = await Promise.all(Array.from({ length: 12 }, () => s.client().login('101', '000111')));
  assert.equal(rs.filter(r => r.status === 401).length, 5);
  assert.equal((await s.client().login('101', PIN.a)).status, 429);
  assert.equal((await s.client().login('102', PIN.b)).status, 200, 'ほかの人は巻き込まない');
  s.clock.now += WINDOW_MS + 1;
  assert.equal((await s.client().login('101', PIN.a)).status, 200);
  for (let i = 0; i < 6; i++) await s.client().login('101', '000111');
  const { pin } = (await s.boss.post('/api/members/101/reset-pin')).body;
  assert.equal((await s.client().login('101', pin)).status, 200);
  s.stop();
});

test('仮の暗証番号のうちは，変えるまで何もできない', async () => {
  const s = await shop();
  const { pin } = (await s.boss.post('/api/members', { id: '103', name: '上野 りく' })).body;
  const c = s.client();
  assert.equal((await c.login('103', pin)).body.member.mustChange, true);
  assert.equal((await c.get('/api/me/draft')).body.code, 'must_change');
  assert.equal((await c.post('/api/pin', { current: pin, next: '111111' })).status, 400);
  assert.equal((await c.post('/api/pin', { current: pin, next: '604812' })).status, 200);
  assert.equal((await c.get('/api/me/draft')).status, 200);
  s.stop();
});

test('暗証番号の変更・再発行・停止・期限切れで，前のログインは切れる', async () => {
  const s = await shop();
  const other = s.client();
  await other.login('101', PIN.a);
  await s.a.post('/api/pin', { current: PIN.a, next: '604812' });
  assert.equal((await other.get('/api/me/draft')).status, 401);
  assert.equal((await s.a.get('/api/me/draft')).status, 200);
  await s.boss.post('/api/members/101/reset-pin');
  assert.equal((await s.a.get('/api/me/draft')).status, 401);
  await s.boss.send('PATCH', '/api/members/102', { active: false });
  assert.equal((await s.b.get('/api/me/draft')).status, 401);
  assert.equal((await s.client().login('102', PIN.b)).status, 401);
  s.clock.now += 15 * DAY;
  assert.equal((await s.boss.get('/api/members')).status, 401);
  s.stop();
});

test('ログアウトした印は使えない', async () => {
  const s = await shop();
  const old = s.a.cookie;
  await s.a.post('/api/logout');
  s.a.cookie = old;
  assert.equal((await s.a.get('/api/me/draft')).status, 401);
  s.stop();
});

test('別のサイトからの操作，JSON でない本文，大きすぎる本文は受け付けない', async () => {
  const s = await shop();
  assert.equal((await s.a.send('POST', '/api/logout', {}, { Origin: 'https://example.com' })).status, 403);
  assert.equal((await s.a.send('POST', '/api/logout', {}, { Origin: 'null' })).status, 403);
  assert.equal((await s.a.send('POST', '/api/logout', '{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await s.a.put('/api/me/draft', { json: 'x'.repeat(300_000) })).status, 413);
  assert.equal((await s.a.get('/api/me/draft')).status, 200, 'ログインは残っている');
  s.stop();
});
