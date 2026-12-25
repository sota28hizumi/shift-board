import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open, startDemo } from './browser.ts';
import { defaultPeriod, otherHalf, periodDays, periodLabel, shiftHalf } from '../../src/core/period.ts';
import { periodId } from '../../src/core/roster.ts';

let s: Awaited<ReturnType<typeof startDemo>>;
before(async () => { s = await startDemo(); });
after(() => s.stop());

const target = defaultPeriod(), pid = periodId(target), day0 = periodDays(target)[0].key;
const HM = (h: number, m = 0) => h * 60 + m;
const track = (b: Awaited<ReturnType<typeof open>>, i: number) => b.all('.tl__track')[i];
const time = (b: Awaited<ReturnType<typeof open>>, i: number) => b.all('.paper__time')[i].textContent;
const saved = (id: string) => (s.db.prepare('SELECT json FROM requests WHERE period_id = ? AND member_id = ?').get(pid, id) as { json: string } | undefined);

test('サーバーなし（GitHub Pages 版）は今までどおり：ログインなし，端末に保存，通信しない', async () => {
  const b = await open();
  await b.see('この端末に自動保存');
  await b.drag(track(b, 0), HM(17), HM(22));
  assert.equal(time(b, 0), '17:00–22:00');
  // 端をつかんで伸ばす・タップで編集パネル・× で消す
  await b.drag(track(b, 0), HM(21, 30), HM(23), b.all('.tl__handle.is-r')[0]);
  assert.equal(time(b, 0), '17:00–23:00');
  await b.drag(track(b, 0), HM(17), HM(18), b.all('.tl__handle.is-l')[0]);
  assert.equal(time(b, 0), '17:30–23:00');
  await b.drag(track(b, 0), HM(8), HM(8) + 2);
  await b.until('編集パネル', () => b.all('.dp').length === 1);
  assert.ok(b.w.localStorage.getItem('shift-board/state-v3').includes(day0));
  b.all('.tl__del')[0].click();
  await b.until('消える', () => time(b, 0) === '－');
  assert.ok(!/提出済み|店に提出する|ログアウト/.test(b.text()));
  assert.deepEqual(b.calls, []);
  assert.deepEqual(b.errors, []);
  b.close();
});

test('ログイン → 入力 → 提出 → 変更 → 出し直し．別の端末でも続きから使える', async () => {
  const b = await open(s.base);
  await b.login('101', '000111');
  await b.see('ID か暗証番号が違います');
  b.fill('暗証番号', '246810'); await b.click('ログイン');
  await b.see('まだ提出していません');
  assert.ok(b.text().includes(periodLabel(target)));
  assert.equal(b.all('.tl__ng').length, 0, '作者の授業の予定が入っていない');

  await b.drag(track(b, 0), HM(17), HM(22));
  await b.click('店に提出する');
  await b.see('提出済み');
  assert.deepEqual(JSON.parse(saved('101')!.json), { shifts: { [day0]: [[HM(17), HM(22)]] }, offDays: [] });

  await b.drag(track(b, 1), HM(10), HM(15));
  await b.see('提出したあとに変更があります');
  assert.equal(Object.keys(JSON.parse(saved('101')!.json).shifts).length, 1, '出し直すまで店には届かない');
  await b.click('出し直す');
  await b.see('まで出し直せます');
  assert.equal(Object.keys(JSON.parse(saved('101')!.json).shifts).length, 2);
  await b.see('自分の ID に自動保存');

  const phone = await open(s.base);
  await phone.login('101');
  await phone.see('まで出し直せます');
  assert.equal(time(phone, 0), '17:00–22:00');
  assert.deepEqual([...b.errors, ...phone.errors], []);
  b.close(); phone.close();
});

test('希望が空のときは，確かめてから出す', async () => {
  const b = await open(s.base);
  await b.login('105');
  await b.click('店に提出する');
  await b.see('希望が1件もありません');
  assert.equal(saved('105'), undefined);
  await b.click('入れる日なしで出す');
  await b.see('まで出し直せます');
  assert.ok(saved('105'));
  b.close();
});

test('公開された確定シフトは，その半月を開くと見える', async () => {
  const b = await open(s.base);
  await b.login('102');
  await b.see('提出');
  await b.click('前の半月');
  await b.see('確定シフト');
  await b.see(periodLabel(shiftHalf(target, -1)));
  assert.ok(b.all('.fixed__row').length > 0);
  await b.see('受付は終わりました');
  b.close();
});

test('前の入力（端末に残っている JSON）を取り込める', async () => {
  const old = JSON.stringify({ version: 3, period: target, target: { hours: 40, days: 8 }, pay: { wage: 1300 },
    fixedNg: [{ id: 'n', dow: 2, start: '10:00', end: '12:00', label: '見本' }], offDays: [],
    shifts: { [day0]: [{ id: 'a', start: '18:00', end: '21:00' }] } });
  const b = await open(s.base, { 'shift-board/state-v3': old });
  await b.login('105');      // 下書きがまだない人
  await b.see('この端末に，前の入力が残っています');
  await b.click('取り込む');
  await b.until('入る', () => time(b, 0) === '18:00–21:00');
  await b.until('保存', () => (s.db.prepare("SELECT json FROM drafts WHERE member_id = '105'").get() as any)?.json.includes('1300'));
  b.close();
});

test('つながらない間の入力は，つながったら送る．2台で食い違ったら止めて知らせる', async () => {
  const b = await open(s.base), c = await open(s.base);
  await b.login('104'); await c.login('104');
  await b.see(periodLabel(target)); await c.see(periodLabel(target));
  b.online = false;
  await b.drag(track(b, 0), HM(17), HM(22));
  await b.see('まだ保存できていません');
  b.online = true;
  await b.see('自分の ID に自動保存');
  await c.drag(track(c, 3), HM(19), HM(21));
  await c.see('別の端末で入力が更新されています');
  await c.click('読み直す');
  await c.until('b の入力が出る', () => c.all('.paper__time').length && time(c, 0)!.includes('17:00–22:00'));
  b.close(); c.close();
});

test('仮の暗証番号なら，まず変えてもらう．ログアウトで画面が閉じる', async () => {
  const boss = await fetch(s.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"id":"S01","pin":"246810"}' });
  const made = await (await fetch(s.base + '/api/members', { method: 'POST', body: '{"id":"106","name":"見本 さん"}',
    headers: { 'Content-Type': 'application/json', Cookie: boss.headers.get('set-cookie')!.split(';')[0] } })).json() as { pin: string };
  const b = await open(s.base);
  await b.login('106', made.pin);
  await b.see('渡された暗証番号は仮のものです');
  b.fill('渡された暗証番号', made.pin); b.fill('新しい暗証番号', '708192'); b.fill('新しい暗証番号（もう一度）', '708193');
  await b.click('変える');
  await b.see('2つの欄で違います');
  b.fill('新しい暗証番号（もう一度）', '708192'); await b.click('変える');
  await b.see('まだ提出していません');
  await b.click('ログアウト');
  await b.see('店から渡された ID');
  b.close();
});

test('入力してすぐログアウトしても保存される．つながらない間はログアウトしたことにしない', async () => {
  const b = await open(s.base);
  await b.login('101'); await b.see(periodLabel(target));
  const free = b.all('.paper__time').findIndex(x => x.textContent === '－');
  await b.drag(track(b, free), HM(7), HM(9));
  b.online = false; await b.click('ログアウト');
  await b.see('まだ保存できていない入力があります');
  await b.click('入力を捨ててログアウト');
  await b.see('まだログアウトできていません');
  b.online = true; await b.click('ログアウト');
  await b.see('店から渡された ID');
  assert.ok((s.db.prepare("SELECT json FROM drafts WHERE member_id = '101'").get() as any).json.includes('"07:00"'));
  b.close();
});

test('別の半月を見ただけでは保存しない．速く切り替えても表示が止まらない', async () => {
  const b = await open(s.base);
  await b.login('102'); await b.see('まで出し直せます');
  const rev = () => (s.db.prepare("SELECT rev FROM drafts WHERE member_id = '102'").get() as any).rev, at = rev();
  await b.click('次の半月'); await b.click('前の半月');
  await b.see('まで出し直せます');
  await new Promise(r => setTimeout(r, 800));
  assert.equal(rev(), at);
  b.close();
});

test('希望と違う確定シフトは，表と時間軸に別の行・別の色で出る．自分の希望は変わらず，出し直しにも混ざらない', async () => {
  const b = await open(s.base);
  await b.login('102'); await b.see('提出');
  const before = () => JSON.stringify([s.db.prepare("SELECT json FROM requests WHERE member_id = '102' ORDER BY period_id").all(), s.db.prepare("SELECT json FROM drafts WHERE member_id = '102'").all()]);
  const at = before();
  assert.equal(b.all('.tl__fixed').length + b.all('.paper__fixed').length, 0, '公開前の半月には出ない');
  await b.click('前の半月'); await b.see('シフト希望と確定');
  const prev = shiftHalf(target, -1), id = periodId(prev), pd = periodDays(prev);
  const get = (t: string) => JSON.parse((s.db.prepare(`SELECT json FROM ${t} WHERE period_id = ? AND member_id = '102'`).get(id) as any).json);
  const want = get('requests').shifts, fixed = get('published');
  const hm = (r: number[]) => r.map(m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')).join('–');
  let diff = 0, out = 0;
  pd.forEach((d, i) => {
    const paper = b.all('.paper__row')[i], row = b.all('.tl__row')[i];
    assert.equal(paper.querySelector('.paper__time')!.textContent, want[d.key] ? hm(want[d.key][0]) : '－', '希望はそのまま');
    assert.equal(row.querySelectorAll('.tl__bar').length, want[d.key] ? 1 : 0);
    assert.equal(row.querySelectorAll('.tl__fixed').length, fixed[d.key] ? 1 : 0);
    assert.equal(paper.querySelector('.paper__ftime')?.textContent, fixed[d.key] ? hm(fixed[d.key][0]) : want[d.key] ? 'シフトなし' : undefined);
    if (fixed[d.key] && hm(fixed[d.key][0]) !== hm(want[d.key][0])) diff++;
    if (want[d.key] && !fixed[d.key]) out++;
  });
  assert.ok(diff && out, '見本に，違う日と入らなかった日がある');
  assert.ok(!b.all('.plain')[0].textContent!.includes('確定'), '提出用テキストは希望だけ');
  await new Promise(r => setTimeout(r, 800));
  assert.equal(before(), at, '見ただけで，提出も下書きも変わらない');

  // 締切を延ばして出し直しても，送られるのは希望だけ
  s.db.prepare('UPDATE periods SET deadline = ? WHERE id = ?').run(Date.now() + 3_600_000, id);
  b.w.dispatchEvent(new b.w.Event('focus')); await b.see('まで出し直せます');
  const free = pd.findIndex(d => !want[d.key] && !b.all('.tl__row')[pd.indexOf(d)].classList.contains('is-off'));
  await b.drag(track(b, free), HM(10), HM(12));
  await b.click('出し直す'); await b.see('まで出し直せます');
  assert.deepEqual(get('requests').shifts, { ...want, [pd[free].key]: [[HM(10), HM(12)]] });
  assert.deepEqual(get('published'), fixed);
  assert.deepEqual(b.errors, []);
  b.close();
});

test('給料の見込みは，出した希望の分と確定シフトの分を，それぞれのシフトから計算して分けて出す', async () => {
  const prev = shiftHalf(target, -1), id = periodId(prev), pd = periodDays(prev), od = periodDays(otherHalf(prev)), oid = periodId(otherHalf(prev));
  const put = (p: string, table: string, json: unknown) => table === 'requests'
    ? s.db.prepare('INSERT OR REPLACE INTO requests VALUES (?, ?, ?, 1)').run(p, '105', JSON.stringify(json))
    : s.db.prepare('INSERT OR REPLACE INTO published VALUES (?, ?, ?)').run(p, '105', JSON.stringify(json));
  const days = (n: number) => Object.fromEntries(od.slice(0, n).map(d => [d.key, [[HM(10), HM(12)]]]));
  // もう半分：希望7日，確定5日．交通費は月8日以上で付くので，希望では付き，確定では付かない
  s.db.prepare('INSERT OR REPLACE INTO periods VALUES (?, 1, 1)').run(oid);
  s.db.prepare('UPDATE periods SET deadline = 1 WHERE id = ?').run(id);      // 前のテストで延ばした締切を戻す
  put(oid, 'requests', { shifts: days(7), offDays: [] }); put(oid, 'published', days(5));
  put(id, 'requests', { shifts: { [pd[0].key]: [[HM(17), HM(22)]], [pd[1].key]: [[HM(18), HM(23, 30)]] }, offDays: [] });
  put(id, 'published', { [pd[0].key]: [[HM(18), HM(22)]] });

  const b = await open(s.base);
  await b.login('105'); await b.see('提出');
  assert.equal(b.all('.strip__fixed, .pay2, .pane__pair').length, 0, '公開前の半月は見込みが1つだけ');
  await b.click('前の半月'); await b.until('見込みが2つ', () => b.all('.pay2').length === 1);
  b.fill('時給', '1200');
  const cells = () => b.all('.pay2 tr').slice(1).map(r => [...r.querySelectorAll('td')].map(c => c.textContent));
  const want = [
    ['9.0h ¥10,800', '4.0h ¥4,800'],        // 時給1,200円
    ['1.5h ¥2,250', '0.0h ¥0'],             // 22時から25%増し
    ['2日 ¥1,640', '1日 ¥0'],               // 820円 × 2日（月9日） ／ 月6日なので付かない
    ['¥14,690', '¥4,800'],
  ];
  await b.until('時給', () => cells()[3][1] === '¥4,800');
  assert.deepEqual(cells(), want);
  assert.ok(b.text().includes('出した希望より −¥9,890'));
  assert.deepEqual(b.all('.pane__pair .pane__money').map(x => x.textContent), ['¥14,690', '¥4,800']);
  assert.equal(b.all('.strip__fixed')[0].textContent, '確定4.0h1日¥4,800');

  // 入力を変えても，出した希望と確定の見込みは動かない．時給を変えると両方に効く
  await b.drag(track(b, 3), HM(10), HM(12));
  await b.see('いま入力中の希望');
  assert.deepEqual(cells(), want);
  b.fill('時給', '1300');
  await b.until('時給の変更', () => cells()[3][1] === '¥5,200');
  assert.equal(cells()[0][0], '9.0h ¥11,700');
  assert.ok(!/¥|見込み/.test(b.all('.paper')[0].textContent + b.all('.plain')[0].textContent!), '店に出す表とテキストには金額を出さない');

  // 希望を出していない半月にシフトが入った場合
  s.db.prepare("DELETE FROM requests WHERE member_id = '105' AND period_id = ?").run(id);
  b.w.dispatchEvent(new b.w.Event('focus'));
  await b.until('未提出', () => cells()[3][0] === '未提出');
  assert.equal(cells()[3][1], '¥5,200');
  assert.deepEqual(b.errors, []);
  b.close();
});
