// 半月の全体．縦＝人，横＝日．1マスの中に 6:30〜23:30 を縮めた帯を置き，朝型・夜型の偏りまで一目で見えるようにする．
import type { Day, Period } from '../core/types';
import { DOW } from '../core/constants';
import { fmtH, pct, toHM } from '../core/time';
import { headcount, needOf, shortages, within, type Range } from '../core/roster';
import type { Board } from './api';

/** 17:00–22:30 → 17–22:30（マスが狭いので 00 分は省く） */
const short = (r: Range) => r.map(m => (m % 60 ? toHM(m).replace(/^0/, '') : String(m / 60))).join('–');
const minutes = (rs: Range[] = []) => rs.reduce((a, [s, e]) => a + e - s, 0);

export function RosterMatrix({ period, days, board, selected, onSelect }: {
  period: Period; days: Day[]; board: Board; selected: string; onSelect: (key: string) => void;
}) {
  const heads = days.map(d => board.members.filter(m => board.assignments[m.id]?.[d.key]?.length).length);
  // 必要人数に届いていない時間の合計（分）．設定がない日は null
  const lacks = days.map(d => {
    const need = needOf(board.needs, d);
    return need.some(n => n) ? shortages(headcount(board.members.map(m => board.assignments[m.id]?.[d.key] ?? [])), need) : null;
  });
  const dayCls = (d: Day) => (d.dow === 0 || d.hol ? ' is-sun' : d.dow === 6 ? ' is-sat' : '') + (d.key === selected ? ' is-on' : '');
  return (
    <div className="mx" tabIndex={0} role="region" aria-label="半月のシフト表">
      <table className="mx__table">
        <thead>
          <tr>
            <th scope="col" className="mx__name">名前</th>
            {days.map(d => (
              <th key={d.key} scope="col" className={'mx__day' + dayCls(d)}>
                <button type="button" aria-pressed={d.key === selected} onClick={() => onSelect(d.key)}
                  aria-label={period.month + '月' + d.date + '日（' + DOW[d.dow] + (d.hol ? '・' + d.hol : '') + '）を開く'}>
                  <b>{d.date}</b>{DOW[d.dow]}
                </button>
              </th>
            ))}
            <th scope="col" className="mx__sum">計</th>
          </tr>
        </thead>
        <tbody>
          {board.members.map(m => {
            const req = board.requests[m.id], asg = board.assignments[m.id] ?? {};
            return (
              <tr key={m.id} className={req ? '' : 'is-wait'}>
                <th scope="row" className="mx__name">{m.name}<small>{m.id}{!m.active && '・停止中'}{!req && m.active && '・未提出'}</small></th>
                {days.map(d => {
                  const got = asg[d.key] ?? [], want = req?.shifts[d.key] ?? [], ng = !!req?.offDays.includes(d.key);
                  const show = got.length ? got : want;
                  const bad = got.some(r => !within(r, want));
                  const label = got.length ? 'シフト ' + got.map(short).join('、') + (bad ? '（希望の時間の外）' : '')
                    : want.length ? '希望 ' + want.map(short).join('、') : ng ? '終日NG' : req ? '希望なし' : '未提出';
                  return (
                    <td key={d.key} className={'mx__cell' + dayCls(d) + (ng ? ' is-ng' : '') + (got.length ? ' is-got' : '') + (bad ? ' is-bad' : '')}
                      title={label} onClick={() => onSelect(d.key)}>
                      <span className="mx__track" aria-hidden="true">
                        {show.map(([s, e], i) => <i key={i} style={{ left: pct(s) + '%', width: (pct(e) - pct(s)) + '%' }} />)}
                      </span>
                      <span className="mx__time" aria-hidden="true">{show.length ? short(show[0]) + (show.length > 1 ? '他' : '') : ng ? 'NG' : ''}</span>
                      <span className="sr">{label}</span>
                    </td>
                  );
                })}
                <td className="mx__sum">{fmtH(Object.values(asg).reduce((a, r) => a + minutes(r), 0))}h
                  <small>希望 {req ? fmtH(Object.values(req.shifts).reduce((a, r) => a + minutes(r), 0)) + 'h' : '–'}</small></td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="mx__name">入れた人数</th>
            {days.map((d, i) => <td key={d.key} className={'mx__head' + dayCls(d) + (heads[i] ? '' : ' is-zero')}>{heads[i]}</td>)}
            <td className="mx__sum" />
          </tr>
          {lacks.some(l => l) && (
            <tr>
              <th scope="row" className="mx__name">足りない時間</th>
              {days.map((d, i) => {
                const l = lacks[i], min = l?.reduce((a, x) => a + x.end - x.start, 0) ?? 0;
                return (
                  <td key={d.key} className={'mx__lack' + dayCls(d) + (min ? ' is-short' : '')} onClick={() => onSelect(d.key)}
                    title={l?.map(x => toHM(x.start) + '–' + toHM(x.end) + ' あと' + x.lack + '人').join('、')}>
                    {!l ? <span className="sr">設定なし</span> : min ? fmtH(min) + 'h' : <><span aria-hidden="true">✓</span><span className="sr">足りている</span></>}
                  </td>
                );
              })}
              <td className="mx__sum" />
            </tr>
          )}
        </tfoot>
      </table>
    </div>
  );
}
