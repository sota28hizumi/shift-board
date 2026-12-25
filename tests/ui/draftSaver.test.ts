import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DraftSaver, type SaveStatus } from '../../src/remote/draftSaver.ts';

const fail = (code: string) => Object.assign(new Error(code), { code });
const tick = (ms = 15) => new Promise(r => setTimeout(r, ms));

test('続けて入力しても，止まってから最後の内容だけ送る', async () => {
  const sent: string[] = [], st: SaveStatus[] = [];
  const s = new DraftSaver(async (j, r) => { sent.push(j); return { rev: r + 1 }; }, x => st.push(x), 0, 'A', 5, 5);
  s.push('B'); s.push('C'); await tick();
  assert.deepEqual(sent, ['C']); assert.equal(st.at(-1), 'saved'); assert.equal(s.unsaved, false);
});

test('返事がなかった内容は，新しい入力があっても同じものを先に送り直す', async () => {
  const sent: [string, number][] = []; let down = true;
  const s = new DraftSaver(async (j, r) => { sent.push([j, r]); if (down) throw fail('offline'); return { rev: 4 + sent.length }; }, () => {}, 3, 'A', 1, 20);
  s.push('B'); await tick(8); s.push('C'); down = false; await tick(40);
  assert.deepEqual(sent, [['B', 3], ['B', 3], ['C', 6]]);
  assert.equal(await s.flush(), true);
});

test('つながらないとき flush は false．止めたあとは二度と送らない', async () => {
  let n = 0;
  const s = new DraftSaver(async () => { n++; throw fail('offline'); }, () => {}, 0, 'A', 1, 10);
  s.push('B');
  assert.equal(await s.flush(), false);
  s.stop(); const at = n; await tick(40);
  assert.equal(n, at);
});

test('別の端末と食い違ったら止める', async () => {
  const st: SaveStatus[] = []; let n = 0;
  const s = new DraftSaver(async () => { n++; throw fail('conflict'); }, x => st.push(x), 0, 'A', 1, 5);
  s.push('B'); await tick(); s.push('C'); await tick();
  assert.equal(n, 1); assert.equal(st.at(-1), 'conflict');
});
