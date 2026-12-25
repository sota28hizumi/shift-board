// シフト表：半月の全体（人 × 日）と，選んだ日の時間軸．
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Period } from '../core/types';
import { defaultPeriod, periodDays, periodLabel, shiftHalf } from '../core/period';
import { headcount, needOf, periodId, shortages, type Range } from '../core/roster';
import { fmtWhen } from '../core/when';
import { pad2 } from '../core/time';
import { Icon } from '../components/icons';
import { ApiError, api, message, type Board } from './api';
import { RosterMatrix } from './RosterMatrix';
import { DayBoard } from './DayBoard';

/** 締切の初期値：提出は1ヶ月前なので，1ヶ月前の同じ半月の最終日 23:59（過ぎていれば3日後） */
export function usualDeadline(p: Period, now = Date.now()): number {
  const back = shiftHalf(shiftHalf(p, -1), -1);
  const days = periodDays(back);
  const t = new Date(back.year, back.month - 1, days[days.length - 1].date, 23, 59).getTime();
  if (t > now) return t;
  const d = new Date(now); d.setDate(d.getDate() + 3); d.setHours(23, 59, 0, 0);
  return d.getTime();
}
const toLocal = (t: number) => {
  const d = new Date(t);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
};

export function RosterPage({ onExpired, onMembers }: { onExpired: () => void; onMembers: () => void }) {
  const [period, setPeriod] = useState<Period>(() => defaultPeriod());
  const [loaded, setBoard] = useState<Board | null>(null);
  const [err, setErr] = useState('');
  const [lost, setLost] = useState('');           // 保存できなかった変更．閉じるまで出しておく
  const [day, setDay] = useState('');
  const [editDeadline, setEditDeadline] = useState(false);
  const [ask, setAsk] = useState<'publish' | 'unpublish' | null>(null);
  const [busy, setBusy] = useState(false);
  const pid = periodId(period);
  const pidNow = useRef(pid); pidNow.current = pid;
  const days = useMemo(() => periodDays(period), [period]);
  const board = loaded?.periodId === pid ? loaded : null;
  const today = days.find(d => d.key === day) ?? days[0];

  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.code === 'login') onExpired(); else setErr(message(e));
  }, [onExpired]);
  // 保存は押した順に1つずつ送る．送っている間は読み直しで画面を戻さない
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const edits = useRef(0);                         // 読み込み中に編集があったら，古い読み込み結果は捨てる
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (pending.current) return;
    const at = edits.current;
    try { const b = await api.board(pid); if (at === edits.current && pidNow.current === pid) { setBoard(b); setErr(''); } } catch (e) { if (pidNow.current === pid) fail(e); }
  }, [pid, fail]);
  const loadNow = useRef(load); loadNow.current = load;
  useEffect(() => {
    setEditDeadline(false); setAsk(null);
    void load();
    const again = () => { void load(); };
    window.addEventListener('focus', again);
    const timer = setInterval(again, 30_000);      // 新しく届いた提出を拾う
    return () => { window.removeEventListener('focus', again); clearInterval(timer); };
  }, [load]);

  const act = async (fn: () => Promise<Board>) => {
    setBusy(true); setErr('');
    try { await queue.current; edits.current++; const b = await fn(); edits.current++; if (pidNow.current === b.periodId) setBoard(b); setAsk(null); setEditDeadline(false); } catch (e) { fail(e); }
    setBusy(false);
  };
  const assign = (mid: string, key: string, ranges: Range[]) => {
    setBoard(b => {
      if (!b) return b;
      const mine = { ...b.assignments[mid], [key]: ranges };
      return { ...b, assignments: { ...b.assignments, [mid]: mine }, changed: b.publishedAt !== null };
    });
    const d = days.find(x => x.key === key);
    const who = (board?.members.find(m => m.id === mid)?.name ?? mid) + ' ' + period.month + '/' + d?.date;
    pending.current++; edits.current++; setSaving(true);
    queue.current = queue.current.then(() => api.assign(pid, mid, key, ranges)).then(() => null, e => e as Error).then(e => {
      pending.current--;
      if (e instanceof ApiError && e.code === 'login') { onExpired(); return; }
      if (e) setLost(who + ' の変更を保存できませんでした。' + message(e));
      // 最後の1つが終わったら，いま開いている半月をサーバーの内容に合わせる
      if (!pending.current) { setSaving(false); void loadNow.current(); }
    });
  };

  const go = (p: Period) => { setPeriod(p); setDay(''); setErr(''); };
  const waiting = board ? board.members.filter(m => m.active && !board.requests[m.id]) : [];
  const count = board ? board.members.filter(m => m.active).length : 0;
  const shortDays = board ? days.filter(d => shortages(headcount(board.members.map(m => board.assignments[m.id]?.[d.key] ?? [])), needOf(board.needs, d)).length).length : 0;
  const openNow = board?.deadline != null && board.deadline > Date.now();

  return (
    <main>
      <section className="desk" aria-label="半月と受付">
        <div className="period">
          <button type="button" className="icon-btn" aria-label="前の半月" onClick={() => go(shiftHalf(period, -1))}><Icon name="prev" /></button>
          <h2 className="period__label" aria-live="polite">{periodLabel(period)}</h2>
          <button type="button" className="icon-btn" aria-label="次の半月" onClick={() => go(shiftHalf(period, 1))}><Icon name="next" /></button>
        </div>
        {board && (editDeadline || board.deadline === null ? (
          <DeadlineForm key={pid} initial={board.deadline ?? usualDeadline(period)} isNew={board.deadline === null} busy={busy}
            onSave={t => { void act(() => api.setDeadline(pid, t)); }} onCancel={() => setEditDeadline(false)} />
        ) : (
          <p className="desk__deadline">
            <span className="desk__label">{openNow ? '締切' : '受付終了'}</span>{fmtWhen(board.deadline)}
            <button type="button" className="btn btn--text" onClick={() => setEditDeadline(true)}>締切を変える</button>
          </p>
        ))}
        {board && board.deadline !== null && count > 0 && (
          <p className="desk__who">
            <span className="desk__label">提出</span><b>{count - waiting.length}</b> / {count}人
            {waiting.length > 0 && <span className="desk__wait">まだの人：{waiting.map(m => m.name).join('、')}</span>}
          </p>
        )}
      </section>

      {lost && (
        <p className="note is-warn" role="alert">{lost} 表は保存されている内容に戻しました。
          <button type="button" className="btn btn--text" onClick={() => setLost('')}>わかった</button></p>
      )}
      {err && <p className="note is-warn" role="alert">{err}</p>}
      {!board ? <p role="status">{err ? '' : '読み込んでいます…'}</p> : count === 0 && board.members.length === 0 ? (
        <section className="blank">
          <p>バイトのメンバーがまだいません。ID を作ると，ここに希望が並びます。</p>
          <button type="button" className="btn btn--fill" onClick={onMembers}>メンバーを追加する</button>
        </section>
      ) : (
        <>
          <RosterMatrix period={period} days={days} board={board} selected={today.key} onSelect={setDay} />
          <ul className="legend" aria-label="凡例">
            <li><i className="legend__want" />希望（まだ入れていない）</li>
            <li><i className="legend__bar" />入れたシフト</li>
            <li><i className="legend__warn" />希望の時間の外</li>
            <li><i className="legend__wait" />未提出</li>
          </ul>

          {board.deadline !== null && (
            <>
              <div className="desk__acts">
                <p className="desk__save" role="status">{saving ? '保存しています…' : board.publishedAt === null ? 'まだ公開していません。バイトには見えていません。'
                  : board.changed ? '公開したあとに変更があります。公開し直すまで，バイトには前の内容が見えています。'
                  : fmtWhen(board.publishedAt) + ' に公開した内容が，バイトに見えています。'}</p>
                {ask ? (
                  <>
                    <span className="desk__ask">{ask === 'publish' ? (shortDays ? '人数が足りない日が' + shortDays + '日あります。' : '') + '全員が，自分の確定シフトを見られるようになります。' : 'バイトの画面から確定シフトが消えます。'}</span>
                    <button type="button" className="btn btn--text" onClick={() => setAsk(null)}>やめる</button>
                    <button type="button" className={'btn ' + (ask === 'publish' ? 'btn--fill' : 'btn--danger')} disabled={busy}
                      onClick={() => { void act(() => (ask === 'publish' ? api.publish(pid) : api.unpublish(pid))); }}>
                      {ask === 'publish' ? '公開する' : '公開を取り下げる'}</button>
                  </>
                ) : (
                  <>
                    {board.publishedAt !== null && <button type="button" className="btn btn--text" onClick={() => setAsk('unpublish')}>公開を取り下げる…</button>}
                    <button type="button" className="btn" disabled={busy} onClick={() => { void act(() => api.fill(pid)); }}>空いている日に希望をそのまま入れる</button>
                    {(board.publishedAt === null || board.changed) && (
                      <button type="button" className="btn btn--fill" onClick={() => setAsk('publish')}>{board.publishedAt === null ? '確定シフトを公開…' : '公開し直す…'}</button>
                    )}
                  </>
                )}
              </div>
              <DayBoard period={period} days={days} day={today} board={board} onDay={setDay} onAssign={assign} />
            </>
          )}
        </>
      )}
    </main>
  );
}

function DeadlineForm({ initial, isNew, busy, onSave, onCancel }: {
  initial: number; isNew: boolean; busy: boolean; onSave: (t: number) => void; onCancel: () => void;
}) {
  const [v, setV] = useState(toLocal(initial));
  return (
    <form className="desk__form" onSubmit={e => { e.preventDefault(); const t = new Date(v).getTime(); if (Number.isFinite(t)) onSave(t); }}>
      <label className="field"><span className="field__label">{isNew ? 'まだ受付していません。締切を決めて始めます' : '締切'}</span>
        <input className="input" type="datetime-local" required aria-label="締切の日時" value={v} onChange={e => setV(e.target.value)} /></label>
      <button type="submit" className="btn btn--fill" disabled={busy}>{isNew ? '受付を始める' : '締切を保存'}</button>
      {!isNew && <button type="button" className="btn btn--text" onClick={onCancel}>やめる</button>}
    </form>
  );
}
