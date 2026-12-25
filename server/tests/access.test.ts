import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, PID, PIN, T0, shop } from './helpers.ts';

const D = '2027-01-18';
const req = (from: number, to: number) => ({ shifts: { [D]: [[from, to]] }, offDays: ['2027-01-20'] });

test('バイトは社員の API をどれも呼べない', async () => {
  const s = await shop();
  await s.b.put(`/api/me/periods/${PID}/request`, req(1020, 1320));
  const calls: [string, string, unknown?][] = [
    ['GET', '/api/members'], ['POST', '/api/members', { id: '199', name: 'x', role: 'manager' }],
    ['PATCH', '/api/members/101', { name: 'x' }], ['PATCH', '/api/members/102', { active: false }],
    ['POST', '/api/members/102/reset-pin', {}], ['POST', '/api/members/S01/reset-pin', {}],
    ['GET', '/api/needs'], ['PUT', '/api/needs', { needs: { 1: new Array(34).fill(2) } }],
    ['GET', `/api/periods/${PID}`], ['PUT', `/api/periods/${PID}`, { deadline: T0 + 99 * DAY }],
    ['PUT', `/api/periods/${PID}/assignments/101/${D}`, { ranges: [[1020, 1320]] }],
    ['POST', `/api/periods/${PID}/fill`, {}], ['POST', `/api/periods/${PID}/publish`, {}], ['DELETE', `/api/periods/${PID}/publish`],
  ];
  const before = JSON.stringify((await s.boss.get(`/api/periods/${PID}`)).body);
  for (const [m, p, b] of calls) {
    const r = await s.a.send(m, p, b);
    assert.equal(r.status, 403, m + ' ' + p);
    assert.ok(!JSON.stringify(r.body).includes('石田'));
    assert.equal((await s.client().send(m, p, b)).status, 401, 'ログイン前 ' + m + ' ' + p);
  }
  assert.equal(JSON.stringify((await s.boss.get(`/api/periods/${PID}`)).body), before, '何も変わっていない');
  s.stop();
});

test('バイト同士で，相手の下書き・希望・確定シフトは見えず，書き換えもできない', async () => {
  const s = await shop();
  await s.a.put('/api/me/draft', { json: JSON.stringify({ version: 3, pay: { wage: 1357 } }), rev: 0 });
  await s.a.put(`/api/me/periods/${PID}/request`, req(1020, 1320));
  await s.boss.post(`/api/periods/${PID}/fill`);
  await s.boss.post(`/api/periods/${PID}/publish`);

  const seen = [await s.b.get('/api/me/draft'), await s.b.get(`/api/me/periods/${PID}`), await s.b.get('/api/me/periods')];
  assert.equal(seen[0].body.json, null);
  assert.equal(seen[1].body.request, null);
  assert.deepEqual(seen[1].body.confirmed.shifts, {});
  assert.ok(!/1357|1020|101/.test(JSON.stringify(seen.map(r => r.body))));

  // 本文や URL で相手の ID を名乗っても，自分の分として扱われるか，届かない
  await s.b.put(`/api/me/periods/${PID}/request`, { ...req(420, 600), memberId: '101', member_id: '101', id: '101' });
  assert.equal((await s.b.get('/api/me/periods/' + PID + '?member=101')).body.request.shifts[D][0][0], 420);
  for (const p of ['/api/members/101/draft', '/api/me/101/draft', `/api/me/periods/${PID}/request/101`]) {
    assert.equal((await s.b.put(p, {})).status, 404);
  }
  assert.deepEqual((await s.a.get(`/api/me/periods/${PID}`)).body.request.shifts, { [D]: [[1020, 1320]] });
  assert.equal((await s.b.get('/api/me/draft')).body.json, null);
  s.stop();
});

test('社員はバイト本人の API を使えず，給料の設定も見えない', async () => {
  const s = await shop();
  await s.a.put('/api/me/draft', { json: JSON.stringify({ version: 3, pay: { wage: 1357 }, fixedNg: [{ dow: 1, start: '09:00', end: '10:00', label: '私用メモ' }] }), rev: 0 });
  await s.a.put(`/api/me/periods/${PID}/request`, { ...req(1020, 1320), pay: { wage: 1357 } });
  assert.equal((await s.boss.get('/api/me/draft')).status, 403);
  assert.equal((await s.boss.put(`/api/me/periods/${PID}/request`, req(1020, 1320))).status, 403);
  const all = JSON.stringify([(await s.boss.get(`/api/periods/${PID}`)).body, (await s.boss.get('/api/members')).body]);
  assert.ok(!/1357|私用メモ|pin_hash|scrypt/.test(all));
  s.stop();
});

test('一番上の画面はログイン前でも開き，存在しないパスは 404', async () => {
  const s = await shop();
  const r = await s.client().get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy')!, /default-src 'self'/);
  for (const p of ['/server/main.ts', '/%2e%2e/package.json', '/..%2fpackage.json']) assert.equal((await s.client().get(p)).status, 404);
  assert.equal((await s.client().login('S01', PIN.boss)).status, 200);
  s.stop();
});

test('別のタブで人が入れ替わったら，前の人の画面からは保存も提出もできない', async () => {
  const s = await shop();
  const as = { 'X-Member': '101' };
  assert.equal((await s.b.send('PUT', '/api/me/draft', { json: '{"version":3}', rev: 0 }, as)).status, 401);
  assert.equal((await s.b.send('PUT', `/api/me/periods/${PID}/request`, req(1020, 1320), as)).status, 401);
  assert.equal((await s.b.get('/api/me/draft')).body.json, null);
  s.stop();
});
