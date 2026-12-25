import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AppState, Bar, FixedNg, PayInput, Period, Target } from './core/types';
import { deserialize, initialState, serialize } from './core/schema';
import { defaultPeriod, periodDays, periodLabel } from './core/period';
import { applyBulk, ngByDow, overlapsNg, withDay } from './core/shifts';
import { calcMoney, moneyOf, otherHalfDays, totals } from './core/calc';
import { plainText, summaryRows } from './core/summary';
import { fmtH, uid, yen } from './core/time';
import type { DayRanges } from './core/roster';
import { loadSaved, save } from './platform/storage';
import { Summary } from './components/Summary';
import { Toolbar } from './components/Toolbar';
import { Timeline } from './components/Timeline';
import { DayPanel } from './components/DayPanel';
import { PayPane } from './components/PayPane';
import { FixedNgPane } from './components/FixedNgPane';
import { TextPane } from './components/TextPane';
import { DataPane } from './components/DataPane';
import { BrandMark, Icon } from './components/icons';

/** 端末に保存済みの状態を復元する．期間だけは常に「提出対象の半月」から始める */
function boot(): AppState {
  const base = initialState();
  const saved = loadSaved();
  if (!saved) return base;
  try { return { ...deserialize(saved, base), period: base.period }; } catch { return base; }
}

/** サーバー版のバイト画面が差し込むもの．渡さなければ今までどおり端末だけで動く */
export interface StaffSlots {
  initial: AppState;
  onChange: (json: string) => void;
  onPeriod: (p: Period) => void;
  header: ReactNode;
  chip: { text: string; bad: boolean };
  top: (st: AppState, load: (json: string) => string | null) => ReactNode;
  submit: (st: AppState) => ReactNode;
  confirmed?: DayRanges;      // 表示中の半月の確定シフト．まだ公開されていなければ無し
  submitted?: DayRanges;      // 表示中の半月に店へ出した希望．まだ出していなければ無し
  otherDays?: { submitted?: number; confirmed?: number };   // 同じ月のもう半分の出勤日数（出した希望・確定）
}

export default function App({ staff }: { staff?: StaffSlots }) {
  const [st, setSt] = useState<AppState>(() => staff?.initial ?? boot());
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [bulk, setBulk] = useState({ start: 17 * 60, end: 22 * 60 });

  const json = useMemo(() => serialize(st), [st]);
  const [saved, setSaved] = useState(true);
  useEffect(() => { if (staff) staff.onChange(json); else setSaved(save(json)); }, [json]);
  useEffect(() => { staff?.onPeriod(st.period); }, [st.period]);

  const { period, shifts, offDays, pay, fixedNg, target } = st;
  const days = useMemo(() => periodDays(period), [period]);
  const ngMap = useMemo(() => ngByDow(fixedNg), [fixedNg]);
  const tot = useMemo(() => totals(days, shifts, offDays), [days, shifts, offDays]);
  const autoOther = useMemo(() => otherHalfDays(period, shifts, offDays), [period, shifts, offDays]);
  const money = useMemo(() => calcMoney(days, shifts, offDays, pay, autoOther), [days, shifts, offDays, pay, autoOther]);
  // 確定シフトが出たら，出した希望での見込みと，確定シフトでの見込みを分ける．
  // もう半分の日数は，希望は出した希望（なければ入力中），確定は確定シフト（なければ希望）で数える
  const fixed = staff?.confirmed;
  const askedOther = staff?.otherDays?.submitted ?? autoOther;
  const split = fixed && {
    asked: staff?.submitted && moneyOf(days, staff.submitted, pay, askedOther),
    fixed: moneyOf(days, fixed, pay, staff?.otherDays?.confirmed ?? askedOther),
  };
  const fixedMin = fixed ? days.reduce((a, d) => a + (fixed[d.key] ?? []).reduce((b, [s, e]) => b + e - s, 0), 0) : 0;
  const rows = useMemo(() => summaryRows(days, shifts, offDays), [days, shifts, offDays]);
  const text = plainText(period, days, rows, tot);
  const warnCount = useMemo(() => {
    let c = 0;
    days.forEach(d => {
      if (offDays[d.key]) return;
      (shifts[d.key] || []).forEach(b => { if (overlapsNg(b, ngMap[d.dow])) c++; });
    });
    return c;
  }, [days, shifts, offDays, ngMap]);

  /* ── 状態の更新 ── */
  const goPeriod = (p: Period) => { setSt(s => ({ ...s, period: p })); setOpenKey(null); };
  const setTarget = (t: Partial<Target>) => setSt(s => ({ ...s, target: { ...s.target, ...t } }));
  const setPay = (p: Partial<PayInput>) => setSt(s => ({ ...s, pay: { ...s.pay, ...p } }));
  const setFixedNg = (f: (l: FixedNg[]) => FixedNg[]) => setSt(s => ({ ...s, fixedNg: f(s.fixedNg) }));
  const setDay = (key: string, bars: Bar[]) => setSt(s => ({ ...s, shifts: withDay(s.shifts, key, bars) }));
  const toggleOff = (key: string) => setSt(s => ({ ...s, offDays: { ...s.offDays, [key]: !s.offDays[key] } }));
  const commitRange = (key: string, r: [number, number], replaceId?: string) =>
    setSt(s => ({
      ...s,
      shifts: withDay(s.shifts, key,
        (s.shifts[key] || []).filter(b => b.id !== replaceId).concat([{ id: uid(), start: r[0], end: r[1] }])),
    }));
  const bulkApply = (kind: 'wd' | 'we') =>
    setSt(s => ({ ...s, shifts: applyBulk(s.shifts, days, s.offDays, kind, bulk.start, bulk.end) }));
  const clearPeriod = () => setSt(s => {
    const sh = { ...s.shifts }, off = { ...s.offDays };
    days.forEach(d => { delete sh[d.key]; delete off[d.key]; });
    return { ...s, shifts: sh, offDays: off };
  });
  const loadJson = (src: string): string | null => {
    try { setSt(deserialize(src, st)); setOpenKey(null); return null; }
    catch (e) { return (e as Error).message; }
  };

  const chip = staff?.chip ?? { text: saved ? 'この端末に自動保存' : '保存できません。ファイルに書き出してください', bad: !saved };
  const gapH = target.hours !== '' ? Number(target.hours) * 60 - tot.min : null;
  const gapD = target.days !== '' ? Number(target.days) - tot.cnt : null;

  return (
    <div className={'app' + (staff ? ' app--staff' : '')}>
      <header className="app-head">
        <div className="brand">
          <BrandMark />
          <div className="brand__text">
            <h1 className="brand__name">シフト希望ボード</h1>
            <p className="brand__sub">{staff ? '半月ぶんの希望をつくって，店に提出する' : '半月ぶんの希望をつくって，下の枠をスクショで提出する'}</p>
          </div>
        </div>
        {/* 1画面目はサマリーで埋まるので，入力場所へすぐ移れるようにする */}
        <a className="btn btn--text" href="#timeline">希望を入力 ↓</a>
        <p className={'save-chip' + (chip.bad ? ' is-bad' : '')} role="status">
          <Icon name={chip.bad ? 'alert' : 'check'} />
          {chip.text}
        </p>
        {staff?.header}
      </header>

      {staff?.top(st, loadJson)}
      {staff?.submit(st)}

      <Summary period={period} days={days} rows={rows} tot={tot} confirmed={staff?.confirmed}
        note={staff && '上の「店に提出する」で店に届きます。画像で送るときは，この点線枠の内側をスクリーンショット'} />

      <Toolbar
        period={period}
        onPeriod={goPeriod}
        onToday={() => goPeriod(defaultPeriod())}
        target={target} onTarget={setTarget}
        bulk={bulk} onBulk={setBulk} onBulkApply={bulkApply}
        onClear={clearPeriod}
      />

      {/* 合計（スクロール中も見えるように固定） */}
      <div className={'strip' + (split ? ' has-fixed' : '')} aria-label="この半月の合計">
        <span className="strip__period">{periodLabel(period)}</span>
        <span className="strip__spacer" />
        {gapH !== null && <span className="strip__gap">{gapH >= 0 ? 'あと' : '超過'} <b>{fmtH(Math.abs(gapH))}h</b></span>}
        {gapD !== null && <span className="strip__gap">{gapD >= 0 ? 'あと' : '超過'} <b>{Math.abs(gapD)}日</b></span>}
        {split && <span className="strip__tag">希望</span>}
        <span className="strip__stat">{fmtH(tot.min)}<small>h</small></span>
        <span className="strip__stat">{tot.cnt}<small>日</small></span>
        <span className="strip__stat is-money">{yen(money.total)}</span>
        {split && (
          <span className="strip__fixed">
            <span className="strip__tag">確定</span>
            <span className="strip__stat">{fmtH(fixedMin)}<small>h</small></span>
            <span className="strip__stat">{split.fixed.workDays}<small>日</small></span>
            <span className="strip__stat">{yen(split.fixed.total)}</span>
          </span>
        )}
      </div>

      <Timeline
        period={period} days={days} shifts={shifts} offDays={offDays} ngMap={ngMap}
        openKey={openKey} confirmed={staff?.confirmed}
        onToggleOpen={k => setOpenKey(o => (o === k ? null : k))}
        onCommit={commitRange}
        onDelete={(k, id) => setDay(k, (shifts[k] || []).filter(b => b.id !== id))}
        onToggleOff={toggleOff}
        renderPanel={(d, i) => (
          <DayPanel
            period={period} day={d}
            bars={shifts[d.key] || []}
            off={!!offDays[d.key]}
            confirmed={staff?.confirmed && (staff.confirmed[d.key] ?? [])}
            ng={ngMap[d.dow] || []}
            prevKey={i > 0 ? days[i - 1].key : null}
            prevBars={i > 0 ? shifts[days[i - 1].key] || [] : []}
            onSetBars={bars => setDay(d.key, bars)}
            onToggleOff={() => toggleOff(d.key)}
            onClose={() => setOpenKey(null)}
          />
        )}
      />

      <ul className="legend" aria-label="凡例">
        <li><i className="legend__bar" />希望</li>
        {staff?.confirmed && <li><i className="legend__fixed" />確定シフト</li>}
        <li><i className="legend__ng" />固定予定</li>
        <li><i className="legend__warn" />固定予定と重なり</li>
        <li><i className="legend__night" />22:00〜 深夜帯</li>
      </ul>
      <p className="hint">日付をタップすると，その日を30分単位で細かく編集できます。</p>
      {warnCount > 0 && (
        <p className="note is-warn">固定予定と重なる希望が{warnCount}件あります。休講などで意図したものなら問題ありません。</p>
      )}

      {staff?.submit(st)}

      <PayPane pay={pay} onPay={setPay} money={money} autoOther={autoOther} split={split} />
      <FixedNgPane fixedNg={fixedNg} onChange={setFixedNg} />
      <TextPane text={text} />
      <DataPane json={json} period={period} onLoad={loadJson}
        lead={staff && '入力内容は自分の ID に保存され，どの端末でログインしても続きから使えます。給料の設定や目標は，提出しても社員の画面には出ません。前の版で「ファイルに書き出す」で作ったファイルも，ここから読み込めます。'} />
    </div>
  );
}
