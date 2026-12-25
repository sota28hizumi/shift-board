// 1日の時間軸．縦＝人．希望（枠だけの帯）の上に，入れるシフト（塗りの帯）をなぞって置く．
// 一番下に30分ごとの人数を棒で出し，手薄な時間が分かるようにする．
import { Fragment, useEffect, useState } from 'react';
import type { Day, Period } from '../core/types';
import { DOW, SHOP } from '../core/constants';
import { clamp, fmtH, pct, toHM } from '../core/time';
import { cleanRanges, headcount, needOf, shortages, toBars, within, type Range } from '../core/roster';
import { TICKS } from '../components/Timeline';
import { TimeSelect } from '../components/TimeSelect';
import { Icon } from '../components/icons';
import { useTrackDrag } from '../components/useTrackDrag';
import type { Board } from './api';

interface Props {
  period: Period; days: Day[]; day: Day; board: Board;
  onDay: (key: string) => void;
  onAssign: (memberId: string, day: string, ranges: Range[]) => void;
}
const span = ([s, e]: Range) => ({ left: pct(s) + '%', width: (pct(e) - pct(s)) + '%' });
const hm = ([s, e]: Range) => toHM(s) + '–' + toHM(e);

export function DayBoard({ period, days, day, board, onDay, onAssign }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => { setOpenId(null); }, [day.key]);

  const got = (id: string) => board.assignments[id]?.[day.key] ?? [];
  const want = (id: string) => board.requests[id]?.shifts[day.key] ?? [];
  const put = (id: string, ranges: Range[]) => { const r = cleanRanges(ranges); if (r) onAssign(id, day.key, r); };
  const { trackProps, previewOf } = useTrackDrag({
    barsOf: id => toBars(got(id)),
    locked: () => false,
    onTap: id => setOpenId(o => (o === id ? null : id)),
    onCommit: (id, r, replace) => put(id, got(id).filter(x => x[0] + '-' + x[1] !== replace).concat([r])),
  });

  // その日に関わりのある人（希望・シフトがある人）を先に，NG と希望なしの人は後ろに並べる
  const rank = (id: string) => (got(id).length || want(id).length ? 0 : board.requests[id] ? 2 : 1);
  const members = [...board.members].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
  const counts = headcount(board.members.map(m => got(m.id)));
  const need = needOf(board.needs, day), hasNeed = need.some(n => n), short = shortages(counts, need);
  const most = Math.max(3, ...counts, ...need);
  const i = days.findIndex(d => d.key === day.key);
  const name = period.month + '月' + day.date + '日（' + DOW[day.dow] + (day.hol ? '・' + day.hol : '') + '）';

  return (
    <section className="day" aria-label={name + 'の1日表'}>
      <div className="day__top">
        <button type="button" className="icon-btn" aria-label="前の日" disabled={i <= 0} onClick={() => onDay(days[i - 1].key)}><Icon name="prev" /></button>
        <h2 className={'day__title' + (day.dow === 0 || day.hol ? ' is-sun' : day.dow === 6 ? ' is-sat' : '')}>{name}</h2>
        <button type="button" className="icon-btn" aria-label="次の日" disabled={i >= days.length - 1} onClick={() => onDay(days[i + 1].key)}><Icon name="next" /></button>
        <p className="day__hint">枠の帯が希望です。横になぞるとシフトが入り，名前を押すと30分単位で直せます。</p>
      </div>

      <div className="tl tl--day">
        <div className="tl__axis" aria-hidden="true">
          {TICKS.map(h => <span key={h} className={'tl__tick' + (h % 2 === 0 ? ' is-even' : '')} style={{ left: pct(h * 60) + '%' }}>{h}</span>)}
        </div>
        <div className="tl__body">
          <div className="tl__hours" aria-hidden="true">
            {TICKS.map(h => <div key={h} className={'tl__hline' + (h === 12 ? ' is-noon' : h === 22 ? ' is-night' : '')} style={{ left: pct(h * 60) + '%' }} />)}
          </div>
          {members.map(m => {
            const req = board.requests[m.id], g = got(m.id), w = want(m.id);
            const ng = !!req?.offDays.includes(day.key);
            const { range: pr, hide } = previewOf(m.id);
            const min = g.reduce((a, [s, e]) => a + e - s, 0);
            const same = JSON.stringify(g) === JSON.stringify(w);
            return (
              <Fragment key={m.id}>
                <div className={'tl__row' + (ng ? ' is-ngday' : '') + (req ? '' : ' is-wait')}>
                  <button type="button" className="tl__day tl__person" aria-expanded={openId === m.id} aria-label={m.name + 'のシフトを編集'}
                    onClick={() => setOpenId(o => (o === m.id ? null : m.id))}>{m.name}</button>
                  <div className="tl__track" data-member={m.id} {...trackProps(m.id)}>
                    {w.map((r, k) => <div key={k} className="tl__want" style={span(r)}><span className="tl__btxt">{g.length ? '' : '希望 ' + hm(r)}</span></div>)}
                    {!w.length && !g.length && <span className="tl__none">{ng ? '終日NG' : req ? '希望なし' : '未提出'}</span>}
                    {toBars(g).map(b => hide === b.id ? null : (
                      <div key={b.id} data-role="bar" data-bar={b.id} className={'tl__bar' + (within([b.start, b.end], w) ? '' : ' is-warn')} style={span([b.start, b.end])}>
                        <span className="tl__btxt">{toHM(b.start)}<span className="tl__bend">–{toHM(b.end)}</span><span className="tl__bdur">{fmtH(b.end - b.start)}h</span></span>
                        <div className="tl__handle is-l" data-role="hl" data-bar={b.id} />
                        <div className="tl__handle is-r" data-role="hr" data-bar={b.id} />
                        <button type="button" className="tl__del" data-role="del" aria-label={m.name + ' ' + hm([b.start, b.end]) + ' を外す'}
                          onClick={() => put(m.id, g.filter(x => x[0] !== b.start))}>×</button>
                      </div>
                    ))}
                    {pr && <div className="tl__bar is-preview" style={span(pr)} />}
                    {pr && <div className="tl__readout is-below" style={{ left: clamp((pct(pr[0]) + pct(pr[1])) / 2, 16, 84) + '%' }}>{hm(pr)}　{fmtH(pr[1] - pr[0])}h</div>}
                  </div>
                  <div className={'tl__total' + (min ? '' : ' is-zero')}>{min ? fmtH(min) + 'h' : '–'}</div>
                  <button type="button" className="tl__ngbtn" disabled={!w.length || same} aria-label={m.name + 'を希望どおりに入れる'}
                    onClick={() => put(m.id, w)}>{w.length ? (same ? '✓ 希望どおり' : '希望どおり') : ''}</button>
                </div>
                {openId === m.id && (
                  <PersonPanel name={m.name} got={g} want={w} onSet={r => put(m.id, r)} onClose={() => setOpenId(null)} />
                )}
              </Fragment>
            );
          })}
        </div>
        <div className="crew" role="img" aria-label={'30分ごとの人数。' + summary(counts) + (hasNeed ? '。必要な人数は，' + summary(need) : '')}>
          <span className="crew__label">人数</span>
          <div className="crew__track">
            {counts.map((n, k) => (
              <span key={k} className={'crew__slot' + (n < need[k] ? ' is-short' : n || hasNeed ? '' : ' is-zero')}>
                {n < need[k] && <u style={{ bottom: (n / most) * 100 + '%', height: ((need[k] - n) / most) * 100 + '%' }} />}
                <i style={{ height: (n / most) * 100 + '%' }} />
                {need[k] > 0 && <s style={{ bottom: (need[k] / most) * 100 + '%' }} />}
                {/* 人数が変わるところにだけ数字を出す */}
                {n !== counts[k - 1] && <b>{n}</b>}
              </span>
            ))}
          </div>
        </div>
      </div>
      {hasNeed ? (
        <p className={'lack' + (short.length ? ' is-short' : '')}>
          {short.length ? <><b>足りない時間</b>{short.map(x => <span key={x.start}>{hm([x.start, x.end])} <b>あと{x.lack}人</b></span>)}</> : '必要人数は，どの時間も足りています。'}
        </p>
      ) : <p className="lack">この曜日の必要人数は，まだ決まっていません。「必要人数」で入れると，足りない時間がここに出ます。</p>}
    </section>
  );
}

/** 読み上げ用：「6:30から0人、17:00から2人」 */
function summary(counts: number[]): string {
  return counts.map((n, k) => (n !== counts[k - 1] ? toHM(SHOP.open + k * SHOP.step) + 'から' + n + '人' : '')).filter(Boolean).join('、');
}

function PersonPanel({ name, got, want, onSet, onClose }: {
  name: string; got: Range[]; want: Range[]; onSet: (r: Range[]) => void; onClose: () => void;
}) {
  const { open, close, step } = SHOP;
  const edit = (k: number, r: Range) => onSet(got.map((x, n) => (n === k ? r : x)));
  const add = () => {
    const last = got.length ? got[got.length - 1][1] + step : 17 * 60;
    const s = last <= close - step ? last : open;
    onSet(got.concat([[s, Math.min(s + 4 * 60, close)]]));
  };
  return (
    <div className="dp" role="group" aria-label={name + 'の編集'}>
      <div className="dp__head"><p className="dp__title">{name}</p></div>
      <p className="dp__hint">希望：{want.length ? want.map(hm).join('、') : 'なし'}</p>
      <ul className="dp__list">
        {got.map((r, k) => (
          <li key={r.join('-')} className="dp__item">
            <span className="field__box">
              <TimeSelect label={'シフト' + (k + 1) + 'の開始'} value={r[0]} min={open} max={close - step} onChange={v => edit(k, [v, Math.max(v + step, r[1])])} />
              <span className="tilde" aria-hidden="true">–</span>
              <TimeSelect label={'シフト' + (k + 1) + 'の終了'} value={r[1]} min={open + step} max={close} onChange={v => edit(k, [Math.min(r[0], v - step), v])} />
            </span>
            <span className="dp__dur">{fmtH(r[1] - r[0])}h</span>
            <button type="button" className="btn btn--text" onClick={() => onSet(got.filter((_, n) => n !== k))}>外す</button>
          </li>
        ))}
      </ul>
      <div className="btn-row dp__actions">
        {want.length > 0 && <button type="button" className="btn" onClick={() => onSet(want)}>希望どおりにする</button>}
        <button type="button" className="btn" onClick={add}>＋ 時間帯を追加</button>
        <span className="strip__spacer" />
        <button type="button" className="btn btn--text" onClick={onClose}>閉じる</button>
      </div>
    </div>
  );
}
