import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, PID, T0, shop } from './helpers.ts';
import { buildRequest, cleanRanges, cleanRequest, headcount, parsePeriodId, periodId, sameRequest, toBars, within } from '../../src/core/roster.ts';
import { periodDays } from '../../src/core/period.ts';

const D = '2027-01-18', E = '2027-01-19';
const url = `/api/me/periods/${PID}/request`;

test('提出 → 調整 → 公開．途中の内容はバイトに見えない', async () => {
  const s = await shop();
  await s.a.put(url, { shifts: { [D]: [[1020, 1320]], [E]: [[600, 900]] }, offDays: ['2027-01-20'] });
  let b = (await s.boss.get(`/api/periods/${PID}`)).body;
  assert.deepEqual(Object.keys(b.requests), ['101'], '102 は未提出');
  assert.deepEqual(b.members.map((m: { id: string }) => m.id), ['101', '102']);

  // 手で入れた日は「まとめて入れる」で上書きしない
  await s.boss.put(`/api/periods/${PID}/assignments/101/${D}`, { ranges: [[1080, 1320]] });
  b = (await s.boss.post(`/api/periods/${PID}/fill`)).body;
  assert.deepEqual(b.assignments['101'], { [D]: [[1080, 1320]], [E]: [[600, 900]] });
  assert.equal((await s.a.get(`/api/me/periods/${PID}`)).body.confirmed, null, '公開前');

  await s.boss.post(`/api/periods/${PID}/publish`);
  assert.deepEqual((await s.a.get(`/api/me/periods/${PID}`)).body.confirmed.shifts, { [D]: [[1080, 1320]], [E]: [[600, 900]] });

  await s.boss.put(`/api/periods/${PID}/assignments/101/${E}`, { ranges: [] });
  b = (await s.boss.get(`/api/periods/${PID}`)).body;
  assert.equal(b.changed, true);
  assert.ok((await s.a.get(`/api/me/periods/${PID}`)).body.confirmed.shifts[E], '公開し直すまで前のまま');
  assert.equal((await s.boss.post(`/api/periods/${PID}/publish`)).body.changed, false);
  assert.equal((await s.a.get(`/api/me/periods/${PID}`)).body.confirmed.shifts[E], undefined);
  await s.boss.send('DELETE', `/api/periods/${PID}/publish`);
  assert.equal((await s.a.get(`/api/me/periods/${PID}`)).body.confirmed, null);
  s.stop();
});

test('受付前と締切後は提出できない．締切を延ばすとまた出せる', async () => {
  const s = await shop();
  const q = { shifts: { [D]: [[1020, 1320]] }, offDays: [] };
  assert.equal((await s.a.put('/api/me/periods/2027-02-H1/request', { shifts: {}, offDays: [] })).body.code, 'not_open');
  s.clock.now = T0 + 5 * DAY - 1;
  assert.equal((await s.a.put(url, q)).status, 200);
  s.clock.now = T0 + 5 * DAY;
  assert.equal((await s.a.put(url, q)).body.code, 'closed');
  assert.equal((await s.a.get(`/api/me/periods/${PID}`)).body.open, false);
  await s.boss.put('/api/periods/' + PID, { deadline: T0 + 6 * DAY });
  assert.equal((await s.a.put(url, q)).status, 200);
  s.stop();
});

test('おかしな提出内容は受け付けない', async () => {
  const s = await shop();
  for (const q of [
    { shifts: { '2027-02-01': [[1020, 1320]] }, offDays: [] },     // 半月の外
    { shifts: { [D]: [[1020, 1500]] }, offDays: [] },              // 受付時間の外
    { shifts: { [D]: [[1025, 1320]] }, offDays: [] },              // 30分に合わない
    { shifts: { [D]: [[1320, 1020]] }, offDays: [] },
    { shifts: { [D]: 'x' }, offDays: [] }, { shifts: [], offDays: [] }, { shifts: {}, offDays: ['x'] }, {},
  ]) assert.equal((await s.a.put(url, q)).status, 400, JSON.stringify(q));
  assert.equal((await s.boss.put(`/api/periods/${PID}/assignments/S01/${D}`, { ranges: [[1020, 1320]] })).status, 400);
  assert.equal((await s.boss.put(`/api/periods/${PID}/assignments/101/2027-02-01`, { ranges: [] })).status, 400);
  s.stop();
});

test('今までの保存データ（JSON）を取り込め，2台で同時に直しても黙って上書きしない', async () => {
  const s = await shop();
  const old = { version: 3, period: { year: 2026, month: 10, half: 'H1' }, target: { hours: 40, days: null },
    pay: { wage: 1200 }, fixedNg: [], offDays: ['2026-10-05'], shifts: { '2026-10-01': [{ id: 's1', start: '17:00', end: '22:00' }] } };
  assert.equal((await s.a.put('/api/me/draft', { json: JSON.stringify(old), rev: 0 })).body.rev, 1);
  const saved = (await s.a.get('/api/me/draft')).body;
  const o = JSON.parse(saved.json);
  assert.deepEqual(o.shifts, old.shifts);
  assert.deepEqual(o.offDays, old.offDays);
  assert.equal(o.target.hours, 40);
  assert.equal((await s.a.put('/api/me/draft', { json: JSON.stringify({ ...old, offDays: [] }), rev: 0 })).body.code, 'conflict');
  assert.equal((await s.a.put('/api/me/draft', { json: 'こわれた', rev: 1 })).status, 400);
  assert.equal((await s.a.get('/api/me/draft')).body.json, saved.json);
  s.stop();
});

test('メンバーの ID は重複させず，自分は停止できない．辞めた人の記録は残る', async () => {
  const s = await shop();
  assert.equal((await s.boss.post('/api/members', { id: 's01', name: 'x' })).status, 409);
  assert.equal((await s.boss.post('/api/members', { id: 'あ1', name: 'x' })).status, 400);
  assert.equal((await s.boss.send('PATCH', '/api/members/S01', { active: false })).status, 400);
  await s.a.put(url, { shifts: { [D]: [[1020, 1320]] }, offDays: [] });
  for (const id of ['101', '102']) await s.boss.send('PATCH', '/api/members/' + id, { active: false });
  const b = (await s.boss.get(`/api/periods/${PID}`)).body;
  assert.deepEqual(b.members, [{ id: '101', name: '青木 はる', active: false }]);
  s.stop();
});

test('共通ロジック', () => {
  const p = parsePeriodId(PID)!;
  assert.deepEqual(p, { year: 2027, month: 1, half: 'H2' });
  assert.equal(periodId(p), PID);
  for (const x of ['2027-13-H1', '2027-1-H1', '2027-01-H3', '../x']) assert.equal(parsePeriodId(x), null);
  assert.deepEqual(cleanRanges([[1140, 1320], [1020, 1140]]), [[1020, 1320]], '隣り合う時間帯は1本になる');
  assert.deepEqual(cleanRequest(p, { shifts: { [D]: [[1020, 1320]] }, offDays: [D] }), { shifts: {}, offDays: [D] });
  const q = buildRequest(periodDays(p), { [D]: toBars([[1020, 1320]]), '2027-02-01': toBars([[1020, 1320]]) }, {});
  assert.ok(sameRequest(q, { shifts: { [D]: [[1020, 1320]] }, offDays: [] }));
  const n = headcount([[[390, 450]], [[420, 480]]]);
  assert.deepEqual(n.slice(0, 4), [1, 2, 1, 0]);
  assert.ok(within([1080, 1200], [[1020, 1320]]) && !within([1000, 1200], [[1020, 1320]]));
});

test('外した日は「まとめて入れる」で復活しない．返事が届かず送り直した下書きは食い違いにしない', async () => {
  const s = await shop();
  await s.a.put(url, { shifts: { [D]: [[1020, 1320]], [E]: [[600, 900]] }, offDays: [] });
  await s.boss.post(`/api/periods/${PID}/fill`);
  await s.boss.put(`/api/periods/${PID}/assignments/101/${D}`, { ranges: [] });
  const b = (await s.boss.post(`/api/periods/${PID}/fill`)).body;
  assert.deepEqual(b.assignments['101'][D], []);
  await s.boss.post(`/api/periods/${PID}/publish`);
  assert.deepEqual((await s.a.get(`/api/me/periods/${PID}`)).body.confirmed.shifts, { [E]: [[600, 900]] });

  const json = JSON.stringify({ version: 3, shifts: { [D]: [{ id: 'x', start: '17:00', end: '22:00' }] } });
  assert.equal((await s.a.put('/api/me/draft', { json, rev: 0 })).body.rev, 1);
  assert.equal((await s.a.put('/api/me/draft', { json, rev: 0 })).body.rev, 1);
  s.stop();
});
