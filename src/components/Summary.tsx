// 提出用サマリー．スクショして店に出すので，テーマに関係なく白地・濃い文字に固定する．
import type { Day, Period } from '../core/types';
import type { SummaryRow } from '../core/summary';
import { DOW } from '../core/constants';
import { fmtH, pad2, toHM } from '../core/time';
import type { DayRanges } from '../core/roster';
import { headLabel } from '../core/summary';

interface Props {
  period: Period;
  days: Day[];
  rows: SummaryRow[];
  tot: { min: number; cnt: number };
  note?: string;
  confirmed?: DayRanges;      // 店が公開した確定シフト．希望とは別の行・別の色で並べる
}

export function Summary({ period, days, rows, tot, note, confirmed }: Props) {
  const ymd = (d: number) => period.year + '/' + pad2(period.month) + '/' + pad2(d);
  const minOf = (key: string) => (confirmed?.[key] ?? []).reduce((a, [s, e]) => a + e - s, 0);
  const fixedMin = days.reduce((a, d) => a + minOf(d.key), 0);
  const fixedDays = days.filter(d => minOf(d.key) > 0).length;
  return (
    <section className="paper-wrap" aria-labelledby="paper-title">
      <div className="paper">
        <h2 id="paper-title" className="paper__title">
          <span>{confirmed ? 'シフト希望と確定' : 'シフト希望'}</span><span>{headLabel(period)}</span>
        </h2>
        <p className="paper__range">{ymd(days[0].date)} – {ymd(days[days.length - 1].date)}</p>
        <ul className="paper__list">
          {rows.map(r => {
            const cls = ['paper__row',
              (r.d.dow === 0 || r.d.hol) ? 'is-sun' : '',
              r.d.dow === 6 ? 'is-sat' : '',
              r.min === 0 ? 'is-none' : '', confirmed ? 'has-fixed' : ''].filter(Boolean).join(' ');
            return (
              <li key={r.d.key} className={cls}>
                <span className="paper__date">{period.month}/{r.d.date}</span>
                <span className="paper__dow">{DOW[r.d.dow]}{r.d.hol ? '祝' : ''}</span>
                {confirmed && <span className="paper__tag">希望</span>}
                {/* 時間帯の途中では改行せず，「、」の後でだけ折り返す */}
                <span className="paper__time">{r.text.split('、').map((t, i, a) => (
                  <span key={i} className="paper__seg">{t}{i < a.length - 1 ? '、' : ''}</span>
                ))}</span>
                <span className="paper__hours">{r.min > 0 ? fmtH(r.min) + 'h' : ''}</span>
                {confirmed && (minOf(r.d.key) > 0 || r.min > 0) && (
                  <span className={'paper__fixed' + (minOf(r.d.key) ? '' : ' is-out')}>
                    <span className="paper__tag">確定</span>
                    <span className="paper__ftime">{minOf(r.d.key) ? confirmed[r.d.key].map(([s, e], i, l) => (
                      <span key={s} className="paper__seg">{toHM(s) + '–' + toHM(e)}{i < l.length - 1 ? '、' : ''}</span>
                    )) : 'シフトなし'}</span>
                    <span className="paper__hours">{minOf(r.d.key) ? fmtH(minOf(r.d.key)) + 'h' : ''}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <p className="paper__total">{confirmed && '希望 '}合計 {fmtH(tot.min)}h ／ 出勤 {tot.cnt}日</p>
        {confirmed && <p className="paper__total is-fixed">確定 合計 {fmtH(fixedMin)}h ／ 出勤 {fixedDays}日</p>}
      </div>
      <p className="paper-note">{note ?? 'この点線枠の内側をスクリーンショットして提出'}</p>
    </section>
  );
}
