// 提出・確定シフトの共通ロジック．サーバーと画面の両方から使う（UI とブラウザ API に依存しない）．
import type { Bar, Day, Period } from './types.ts';
import { SHOP, SLOTS } from './constants.ts';
import { periodDays } from './period.ts';
import { pad2 } from './time.ts';
import { normalize } from './shifts.ts';

/** 開始・終了（0:00 からの分） */
export type Range = [number, number];
/** 日付キー → 時間帯．時間帯のない日はキーを持たない */
export type DayRanges = Record<string, Range[]>;

/** 店に出す内容．給料・目標・固定予定は含めない */
export interface Request {
  shifts: DayRanges;
  offDays: string[];
}

export const periodId = (p: Period) => p.year + '-' + pad2(p.month) + '-' + p.half;

export function parsePeriodId(id: string): Period | null {
  const m = /^(20\d{2})-(0[1-9]|1[0-2])-(H[12])$/.exec(id);
  return m ? { year: +m[1], month: +m[2], half: m[3] as Period['half'] } : null;
}

export const toRanges = (bars: Bar[] = []): Range[] => bars.map(b => [b.start, b.end]);
/** 画面用のバーに戻す．id は時間帯から決める（再描画で変わらないように） */
export const toBars = (ranges: Range[] = []): Bar[] =>
  ranges.map(([start, end]) => ({ id: start + '-' + end, start, end }));

/** 外から来た時間帯を検査する．受付時間の外・30分に合わない値は受け付けない（null） */
export function cleanRanges(raw: unknown): Range[] | null {
  if (!Array.isArray(raw) || raw.length > SLOTS) return null;
  const bars: Bar[] = [];
  for (const r of raw) {
    if (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isInteger)) return null;
    const [start, end] = r as Range;
    if (start < SHOP.open || end > SHOP.close || end <= start) return null;
    if ((start - SHOP.open) % SHOP.step || (end - SHOP.open) % SHOP.step) return null;
    bars.push({ id: 'x', start, end });
  }
  return toRanges(normalize(bars));
}

/** 提出内容を検査する．対象の半月の外の日付が混じっていたら受け付けない（null） */
export function cleanRequest(period: Period, raw: unknown): Request | null {
  if (!raw || typeof raw !== 'object') return null;
  const { shifts, offDays } = raw as { shifts?: unknown; offDays?: unknown };
  if (!shifts || typeof shifts !== 'object' || Array.isArray(shifts) || !Array.isArray(offDays)) return null;
  const keys = new Set(periodDays(period).map(d => d.key));
  if (!offDays.every(k => typeof k === 'string' && keys.has(k))) return null;
  const off = [...new Set(offDays as string[])].sort();
  const out: DayRanges = {};
  for (const k of Object.keys(shifts).sort()) {
    if (!keys.has(k)) return null;
    const r = cleanRanges((shifts as Record<string, unknown>)[k]);
    if (!r) return null;
    if (r.length && !off.includes(k)) out[k] = r;
  }
  return { shifts: out, offDays: off };
}

/** 入力中の状態から，その半月に出す内容だけを取り出す */
export function buildRequest(days: Day[], shifts: Record<string, Bar[]>, offDays: Record<string, boolean>): Request {
  const out: Request = { shifts: {}, offDays: [] };
  days.forEach(d => {
    if (offDays[d.key]) out.offDays.push(d.key);
    else if (shifts[d.key]?.length) out.shifts[d.key] = toRanges(shifts[d.key]);
  });
  return out;
}

export const sameRequest = (a: Request, b: Request) =>
  JSON.stringify([sortKeys(a.shifts), a.offDays]) === JSON.stringify([sortKeys(b.shifts), b.offDays]);
export const sameRanges = (a: DayRanges, b: DayRanges) =>
  JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const sortKeys = (o: DayRanges) => Object.keys(o).filter(k => o[k].length).sort().map(k => [k, o[k]]);

/** 30分ごとの人数 */
export function headcount(people: Range[][]): number[] {
  const n = new Array<number>(SLOTS).fill(0);
  people.forEach(ranges => ranges.forEach(([s, e]) => {
    for (let m = s; m < e; m += SHOP.step) n[(m - SHOP.open) / SHOP.step]++;
  }));
  return n;
}

/** r が希望の時間帯にすべて収まっているか */
export const within = (r: Range, wants: Range[] = []) => wants.some(w => w[0] <= r[0] && r[1] <= w[1]);

/** 曜日（0=日 〜 6=土）ごとの必要人数．30分ごとに SLOTS 個．設定のない曜日は持たない */
export type Needs = Record<string, number[]>;
export const MAX_NEED = 99;

/** 祝日は土日祝の側で考えるので，日曜の人数を使う */
export const needOf = (needs: Needs, d: Day): number[] => needs[d.hol ? 0 : d.dow] ?? new Array<number>(SLOTS).fill(0);

/** 外から来た必要人数を検査する．曜日・個数・人数のどれかがおかしければ受け付けない（null） */
export function cleanNeeds(raw: unknown): Needs | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Needs = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!/^[0-6]$/.test(k) || !Array.isArray(v) || v.length !== SLOTS) return null;
    if (!v.every(n => Number.isInteger(n) && n >= 0 && n <= MAX_NEED)) return null;
    out[k] = v as number[];
  }
  return out;
}

export interface Shortage { start: number; end: number; lack: number }
/** 必要人数に届いていない時間帯．足りない人数が同じ間はひとつにまとめる */
export function shortages(counts: number[], need: number[]): Shortage[] {
  const out: Shortage[] = [];
  need.forEach((n, i) => {
    const lack = n - (counts[i] ?? 0), start = SHOP.open + i * SHOP.step, last = out[out.length - 1];
    if (lack <= 0) return;
    if (last && last.end === start && last.lack === lack) last.end += SHOP.step;
    else out.push({ start, end: start + SHOP.step, lack });
  });
  return out;
}
