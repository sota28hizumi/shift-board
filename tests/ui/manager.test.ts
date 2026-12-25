import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open, startDemo } from './browser.ts';
import { defaultPeriod, periodDays, shiftHalf } from '../../src/core/period.ts';
import { periodId } from '../../src/core/roster.ts';

let s: Awaited<ReturnType<typeof startDemo>>;
before(async () => { s = await startDemo(); });
after(() => s.stop());

const target = defaultPeriod(), pid = periodId(target), days = periodDays(target);
const HM = (h: number, m = 0) => h * 60 + m;
const boss = async () => { const b = await open(s.base); await b.login('S01'); await b.see('まだの人'); return b; };
const saved = (id: string, day: string) => JSON.parse((s.db.prepare(
  'SELECT json FROM assignments WHERE period_id = ? AND member_id = ? AND day = ?').get(pid, id, day) as { json: string } | undefined)?.json ?? 'null');

test('全員の希望が1つの表に並び，未提出の人が分かる', async () => {
  const b = await boss();
  assert.equal(b.all('.mx tbody tr').length, 5);
  assert.equal(b.all('.mx tbody tr.is-wait').length, 2);
  assert.match(b.text(), /提出3 \/ 5人まだの人：青木 はる、大森 ゆい/);
  assert.equal(b.all('.mx tbody tr')[0].querySelectorAll('td.mx__cell').length, days.length);
  assert.deepEqual(b.errors, []);
  b.close();
});

test('なぞって入れる → 端を伸ばす → 外す → 希望どおり．そのつど保存され，人数の棒が変わる', async () => {
  const b = await boss();
  const d = days[0].key;
  const tr = () => b.doc.querySelector('.tl--day [data-member="101"]')!;
  await b.drag(tr(), HM(17), HM(22));
  await b.until('保存', () => saved('101', d));
  assert.deepEqual(saved('101', d), [[HM(17), HM(22)]]);
  assert.ok(tr().querySelector('.tl__bar.is-warn'), '希望のない時間なので印が付く');
  assert.match(b.doc.querySelector('.crew')!.getAttribute('aria-label')!, /17:00から1人、22:00から0人/);
  await b.drag(tr(), HM(21, 30), HM(23), tr().querySelector('.tl__handle.is-r')!);
  await b.until('伸びる', () => saved('101', d)?.[0][1] === HM(23));
  (tr().querySelector('.tl__del') as HTMLElement).click();
  await b.until('外れる', () => saved('101', d)?.length === 0);

  // 希望のある日を開いて「希望どおり」
  const want = JSON.parse((s.db.prepare("SELECT json FROM requests WHERE period_id = ? AND member_id = '102'").get(pid) as any).json).shifts;
  const day = Object.keys(want)[0], i = days.findIndex(x => x.key === day);
  b.all('.mx__day button')[i].click();
  await b.click('石田 そらを希望どおりに入れる');
  await b.until('入る', () => saved('102', day));
  assert.deepEqual(saved('102', day), want[day]);
  assert.equal(b.doc.querySelector('.tl--day [data-member="102"] .tl__bar.is-warn'), null);

  // 名前を押して30分単位で直す
  await b.click('石田 そらのシフトを編集');
  await b.until('編集', () => b.input('シフト1の終了'));
  b.fill('シフト1の終了', String(HM(12)));
  await b.until('直る', () => saved('102', day)?.[0][1] === HM(12));
  assert.deepEqual(b.errors, []);
  b.close();
});

test('まとめて入れて公開するまで，バイトには見えない', async () => {
  const b = await boss(), staff = await open(s.base);
  await staff.login('103'); await staff.see('提出');
  await b.click('空いている日に希望をそのまま入れる');
  await b.until('全部入る', () => (s.db.prepare("SELECT count(*) n FROM assignments WHERE period_id = ? AND member_id = '103'").get(pid) as any).n > 0);
  staff.w.dispatchEvent(new staff.w.Event('focus'));
  await new Promise(r => setTimeout(r, 200));
  assert.ok(!staff.text().includes('確定シフト'));
  await b.click('確定シフトを公開…'); await b.see('全員が，自分の確定シフトを見られるようになります');
  await b.click('公開する'); await b.see('バイトに見えています');
  staff.w.dispatchEvent(new staff.w.Event('focus'));
  await staff.see('確定シフト');
  assert.ok(!staff.text().includes('石田'), 'ほかの人の名前は出ない');
  const d = b.doc.querySelector('.tl--day [data-member="105"]')!;
  await b.drag(d, HM(9), HM(12));
  await b.see('公開したあとに変更があります');
  b.close(); staff.close();
});

test('新しい半月の受付を始め，締切を変えられる', async () => {
  const b = await boss();
  await b.click('次の半月');
  await b.see('まだ受付していません');
  await b.click('受付を始める');
  await b.click('締切を変える');
  await b.until('欄', () => b.input('締切の日時'));
  b.fill('締切の日時', '2030-01-05T21:00'); await b.click('締切を保存');
  await b.see('1/5(土) 21:00');
  const p = s.db.prepare('SELECT deadline FROM periods WHERE id = ?').get(periodId(shiftHalf(target, 1))) as { deadline: number };
  assert.equal(p.deadline, new Date(2030, 0, 5, 21, 0).getTime());
  b.close();
});

test('メンバーを追加すると仮の暗証番号が1回だけ出て，その人がログインできる．再発行と停止もできる', async () => {
  const b = await boss();
  await b.click('メンバー');
  await b.until('次の番号', () => b.input('ID')?.value === '106');
  b.fill('名前', '見本 新人'); await b.click('追加する');
  await b.see('見本 新人 さんのログイン');
  const pin = b.all('.slip__list dd')[1].textContent!;
  assert.match(pin, /^\d{6}$/);
  await b.click('渡したので閉じる');
  assert.ok(!b.text().includes(pin));
  const n = await open(s.base);
  await n.login('106', pin); await n.see('仮のものです'); n.close();

  await b.click('見本 新人の暗証番号を再発行'); await b.click('再発行する');
  await b.until('新しい番号', () => b.all('.slip__list dd')[1]?.textContent && b.all('.slip__list dd')[1].textContent !== pin);
  await b.click('見本 新人を停止'); await b.click('停止する');
  await b.see('停止中');
  const x = await open(s.base);
  await x.login('106', b.all('.slip__list dd')[1].textContent!); await x.see('ID か暗証番号が違います'); x.close();
  assert.equal(b.button('見本 店長を停止'), undefined, '自分は停止できない');
  b.close();
});

test('最初の起動：社員を作ると，メンバー追加の案内が出る', async () => {
  const { createServer } = await import('node:http');
  const { createApp } = await import('../../server/app.ts');
  const { openDb } = await import('../../server/db.ts');
  const db = openDb(':memory:'), srv = createServer(createApp({ db }));
  await new Promise<void>(ok => srv.listen(0, '127.0.0.1', ok));
  const b = await open('http://127.0.0.1:' + (srv.address() as any).port);
  await b.see('最初の社員をつくる');
  b.fill('名前', '見本 店長'); b.fill('暗証番号', '739201'); await b.click('はじめる');
  await b.see('バイトのメンバーがまだいません');
  b.close(); srv.closeAllConnections(); srv.close(); db.close();
});

test('保存中に半月を切り替えても表示が止まらず，保存できなかった変更は知らせ続ける', async () => {
  const b = await boss();
  const tr = () => b.doc.querySelector('.tl--day [data-member="105"]')!;
  void b.drag(tr(), HM(18), HM(20));
  await b.click('前の半月');
  await b.see('受付終了');
  await b.click('次の半月'); await b.see('まだの人');
  b.online = false;
  await b.drag(tr(), HM(7), HM(8));
  await b.see('変更を保存できませんでした');
  b.online = true;
  await b.drag(tr(), HM(21), HM(22));
  await b.until('保存', () => saved('105', days[0].key)?.some((r: number[]) => r[0] === HM(21)));
  await b.see('変更を保存できませんでした');
  await b.click('わかった');
  b.close();
});

test('必要人数を曜日ごとに30分単位で決めると，シフト表に足りない時間が出て，埋めると消える', async () => {
  s.db.exec('DELETE FROM needs; DELETE FROM assignments;');
  const need = (dow: number) => JSON.parse((s.db.prepare('SELECT json FROM needs WHERE dow = ?').get(dow) as { json: string } | undefined)?.json ?? 'null') as number[] | null;
  const at = (h: number, m = 0) => (HM(h, m) - HM(6, 30)) / 30;
  const b = await boss();
  await b.see('この曜日の必要人数は，まだ決まっていません');
  assert.equal(b.all('.mx__lack').length, 0);

  await b.click('必要人数'); await b.until('欄', () => b.input('人数'));
  b.fill('開始', String(HM(17))); b.fill('終了', String(HM(20))); b.fill('人数', '2');
  await b.click('この時間に入れる');
  await b.until('保存', () => need(1)?.[at(17)] === 2);
  b.fill('19:30からの人数', '1');            // 1マスだけ直す
  await b.until('1マス', () => need(1)?.[at(19, 30)] === 1);
  assert.deepEqual(need(1), Array.from({ length: 34 }, (_, i) => (i >= at(17) && i < at(19, 30) ? 2 : i === at(19, 30) ? 1 : 0)));
  assert.equal(need(2), null, 'ほかの曜日は変わらない');
  await b.click('月曜の人数を平日すべてに'); await b.until('平日', () => need(5));
  await b.click('月曜の人数を土日に'); await b.until('土日', () => need(0) && need(6));
  assert.deepEqual(need(0), need(1));

  // つながらない間の変更は残り，もう一度保存できる
  await b.click('土曜日'); b.online = false;
  b.fill('08:00からの人数', '1'); await b.see('まだ保存できていません');
  b.online = true; await b.click('もう一度保存する'); await b.until('送り直し', () => need(6)![at(8)] === 1);
  assert.equal(need(1)![at(8)], 0);

  await b.click('シフト表'); await b.see('足りない時間');
  const lack = () => b.all('.lack')[0].textContent!, d = days[0].key;
  b.all('.mx__day button')[0].click();
  await b.until('足りない時間', () => lack().includes('17:00–19:30 あと2人') && lack().includes('19:30–20:00 あと1人'));
  assert.equal(b.all('.mx__lack').length, days.length);
  const cell = () => b.all('.mx__lack')[0].textContent;
  const all = cell();
  await b.drag(b.doc.querySelector('.tl--day [data-member="101"]')!, HM(17), HM(20));
  await b.until('1人入る', () => lack().includes('17:00–19:30 あと1人') && !lack().includes('19:30–20:00'));
  assert.notEqual(cell(), all);
  await b.click(b.button('公開し直す…') ? '公開し直す…' : '確定シフトを公開…');
  await b.see('人数が足りない日が'); await b.click('やめる');
  await b.drag(b.doc.querySelector('.tl--day [data-member="105"]')!, days[0].dow === 6 ? HM(8) : HM(17), HM(20));
  await b.until('足りる', () => lack().includes('17:00') === false);
  await b.until('保存', () => saved('105', d));
  assert.deepEqual(b.errors, []);
  b.close();
});
