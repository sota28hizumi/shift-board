import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PID, shop } from './helpers.ts';
import { headcount, needOf, shortages } from '../../src/core/roster.ts';
import { periodDays } from '../../src/core/period.ts';

const HM = (h: number, m = 0) => h * 60 + m;
const slots = (from: number, to: number, n: number) => Array.from({ length: 34 }, (_, i) => (HM(6, 30) + i * 30 >= from && HM(6, 30) + i * 30 < to ? n : 0));

test('足りない時間は30分ごとに数え，足りない人数が変わるところで分ける', () => {
  const need = slots(HM(17), HM(22), 3);
  const counts = headcount([[[HM(17), HM(20)]], [[HM(18, 30), HM(23)]], [[HM(9), HM(12)]]]);
  assert.deepEqual(shortages(counts, need), [
    { start: HM(17), end: HM(18, 30), lack: 2 },
    { start: HM(18, 30), end: HM(20), lack: 1 },
    { start: HM(20), end: HM(22), lack: 2 },
  ]);
  assert.deepEqual(shortages(headcount([[[HM(17), HM(22)]], [[HM(17), HM(22)]], [[HM(17), HM(22)]], [[HM(17), HM(22)]]]), need), []);
  assert.deepEqual(shortages(headcount([]), slots(0, 0, 0)), []);
});

test('曜日ごとに引き，祝日は日曜の人数を使う．設定のない曜日は0人', () => {
  const d = periodDays({ year: 2027, month: 1, half: 'H1' });      // 1/1（金・元日），1/8（金）
  const needs = { 0: slots(HM(10), HM(12), 5), 5: slots(HM(10), HM(12), 2) };
  assert.equal(Math.max(...needOf(needs, d[0])), 5);
  assert.equal(Math.max(...needOf(needs, d[7])), 2);
  assert.equal(Math.max(...needOf(needs, d[5])), 0);
});

test('必要人数は社員だけが保存でき，送った曜日だけが変わる．バイトの画面には渡らない', async () => {
  const s = await shop();
  const mon = slots(HM(17), HM(22), 2), sat = slots(HM(10), HM(22), 87);
  assert.deepEqual((await s.boss.get('/api/needs')).body.needs, {});
  await s.boss.put('/api/needs', { needs: { 1: mon } });
  assert.deepEqual((await s.boss.put('/api/needs', { needs: { 6: sat } })).body.needs, { 1: mon, 6: sat });
  assert.deepEqual((await s.boss.get('/api/periods/' + PID)).body.needs, { 1: mon, 6: sat });
  for (const needs of [null, [], { 7: mon }, { '-1': mon }, { 1: mon.slice(1) }, { 1: mon.map(() => -1) }, { 1: mon.map(() => 1.5) }, { 1: mon.map(() => '2') }, { 1: mon.map(() => 100) }, { 1: mon, x: mon }]) {
    assert.equal((await s.boss.put('/api/needs', { needs })).status, 400, JSON.stringify(needs)?.slice(0, 40));
  }
  assert.deepEqual((await s.boss.get('/api/needs')).body.needs, { 1: mon, 6: sat }, 'おかしな値では変わらない');
  await s.boss.post(`/api/periods/${PID}/publish`);
  const seen = JSON.stringify([(await s.a.get('/api/me/periods/' + PID)).body, (await s.a.get('/api/me/periods')).body, (await s.a.get('/api/session')).body]);
  assert.ok(!/needs|87/.test(seen));
  s.stop();
});
