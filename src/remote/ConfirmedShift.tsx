// 店が公開した自分の確定シフト．
import type { Day, Period } from '../core/types';
import { DOW } from '../core/constants';
import { fmtH, toHM } from '../core/time';
import { headLabel } from '../core/summary';
import { fmtWhen } from '../core/when';
import type { DayRanges, Request } from '../core/roster';

export function ConfirmedShift({ period, days, shifts, publishedAt, request }: {
  period: Period; days: Day[]; shifts: DayRanges; publishedAt: number; request: Request | null;
}) {
  const work = days.filter(d => shifts[d.key]?.length);
  const min = work.reduce((a, d) => a + shifts[d.key].reduce((b, [s, e]) => b + e - s, 0), 0);
  return (
    <section className="fixed" aria-labelledby="fixed-title">
      <h2 id="fixed-title" className="fixed__title">確定シフト　{headLabel(period)}</h2>
      <p className="fixed__sub">{fmtWhen(publishedAt)} に店が公開</p>
      {work.length === 0 ? <p>この半月に入っているシフトはありません。</p> : (
        <ul className="fixed__list">
          {work.map(d => {
            const same = JSON.stringify(shifts[d.key]) === JSON.stringify(request?.shifts[d.key] ?? []);
            return (
              <li key={d.key} className={'fixed__row' + (d.dow === 0 || d.hol ? ' is-sun' : d.dow === 6 ? ' is-sat' : '')}>
                <span className="fixed__date">{period.month}/{d.date}<small>{DOW[d.dow]}{d.hol ? '祝' : ''}</small></span>
                <span className="fixed__time">{shifts[d.key].map(([s, e]) => toHM(s) + '–' + toHM(e)).join('、')}</span>
                {!same && <span className="fixed__diff">希望と違う時間</span>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="fixed__total">合計 {fmtH(min)}h ／ 出勤 {work.length}日</p>
    </section>
  );
}
