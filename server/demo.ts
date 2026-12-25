// お試し用の見本データ．名前はすべて架空．暗証番号が公開されているので，本物の情報は入れないこと．
import type { DB } from './db.ts';
import { tx } from './db.ts';
import { hashPin } from './auth.ts';
import { defaultPeriod, isWeekendLike, periodDays, shiftHalf } from '../src/core/period.ts';
import { periodId, toBars, type DayRanges, type Range } from '../src/core/roster.ts';
import { SHOP, SLOTS } from '../src/core/constants.ts';
import { initialState, serialize } from '../src/core/schema.ts';
import type { AppState } from '../src/core/types.ts';

export const DEMO_PIN = '246810';
const STAFF: [string, string][] = [
  ['101', '青木 はる'], ['102', '石田 そら'], ['103', '上野 りく'], ['104', '江口 なお'], ['105', '大森 ゆい'],
];
const HM = (h: number, m = 0) => h * 60 + m;
// 人ごとの入り方．[平日, 土日祝]
const HABIT: Record<string, [Range | null, Range | null]> = {
  '101': [[HM(17), HM(22)], [HM(10), HM(18)]],
  '102': [[HM(7), HM(13)], null],
  '103': [[HM(18), HM(23, 30)], [HM(13), HM(21)]],
  '104': [[HM(9), HM(15)], [HM(9), HM(15)]],
};

export async function seedDemo(db: DB, now: number) {
  if (db.prepare('SELECT 1 FROM members LIMIT 1').get()) return;
  const hash = await hashPin(DEMO_PIN);
  const target = defaultPeriod(new Date(now));
  const before = shiftHalf(target, -1);
  tx(db, () => {
    const member = db.prepare('INSERT INTO members VALUES (?, ?, ?, ?, 0, 1, ?)');
    member.run('S01', '見本 店長', 'manager', hash, now);
    STAFF.forEach(([id, name]) => member.run(id, name, 'staff', hash, now));

    const day = 24 * 60 * 60 * 1000;
    db.prepare('INSERT INTO periods VALUES (?, ?, NULL)').run(periodId(target), endOfDay(now + 5 * day));
    db.prepare('INSERT INTO periods VALUES (?, ?, ?)').run(periodId(before), now - 5 * day, now - 2 * day);

    const request = db.prepare('INSERT INTO requests VALUES (?, ?, ?, ?)');
    const assign = db.prepare('INSERT INTO assignments VALUES (?, ?, ?, ?)');
    // 提出した人は，入力画面にも同じ内容が残っている
    const drafts: Record<string, AppState> = {};
    const publish = db.prepare('INSERT INTO published VALUES (?, ?, ?)');
    for (const [pid, p, ids] of [
      [periodId(target), target, ['102', '103', '104']],            // 101 と 105 は未提出
      [periodId(before), before, ['101', '102', '103', '104']],
    ] as const) {
      ids.forEach((id, n) => {
        const [wd, we] = HABIT[id];
        const shifts: DayRanges = {}, offDays: string[] = [];
        periodDays(p).forEach((d, i) => {
          const r = isWeekendLike(d) ? we : wd;
          if ((i + n * 2) % 7 === 5) offDays.push(d.key);
          else if (r && (i + n) % 3 !== 2) shifts[d.key] = [r];
        });
        const draft = drafts[id] ??= { ...initialState(new Date(now)), fixedNg: [] };
        Object.keys(shifts).forEach(k => { draft.shifts[k] = toBars(shifts[k]); });
        offDays.forEach(k => { draft.offDays[k] = true; });
        request.run(pid, id, JSON.stringify({ shifts, offDays }), now - (n + 1) * 5 * 60 * 60 * 1000 - (p === before ? 6 * day : 0));
        if (p === before) {
          // 希望どおりの日のほかに，短くなった日と入らなかった日を1日ずつ混ぜる
          const fixed: DayRanges = {};
          Object.keys(shifts).forEach((k, i) => {
            const [s, e] = shifts[k][0];
            if (i !== 2) fixed[k] = i === 1 ? [[s + 60, e - 60]] : shifts[k];
          });
          Object.keys(shifts).forEach(k => assign.run(pid, id, k, JSON.stringify(fixed[k] ?? [])));
          publish.run(pid, id, JSON.stringify(fixed));
        }
      });
    }
    // 必要人数：平日は昼と夜に1人（金曜の夜は2人），土日は昼が1人で夕方が2人
    const need = db.prepare('INSERT INTO needs VALUES (?, ?)');
    for (let dow = 0; dow < 7; dow++) {
      const weekend = dow === 0 || dow === 6;
      need.run(dow, JSON.stringify(Array.from({ length: SLOTS }, (_, i) => {
        const m = SHOP.open + i * SHOP.step, at = (a: number, b: number) => m >= HM(a) && m < HM(b);
        return weekend ? (at(10, 14) ? 1 : at(14, 20) ? 2 : 0) : at(18, 22) ? (dow === 5 ? 2 : 1) : at(9, 13) ? 1 : 0;
      })));
    }
    const save = db.prepare('INSERT INTO drafts VALUES (?, ?, 1)');
    Object.keys(drafts).forEach(id => save.run(id, serialize(drafts[id])));
  });
}

const endOfDay = (t: number) => { const d = new Date(t); d.setHours(23, 59, 0, 0); return d.getTime(); };
