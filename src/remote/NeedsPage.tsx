// 曜日ごと・30分ごとの必要人数．変えたらすぐ保存し，シフト表の「足りない時間」に使う．
import { useCallback, useEffect, useRef, useState } from 'react';
import { DOW, SHOP, SLOTS } from '../core/constants';
import { MAX_NEED, type Needs } from '../core/roster';
import { toHM } from '../core/time';
import { TimeSelect } from '../components/TimeSelect';
import { ApiError, api, message } from './api';

const WEEK = [1, 2, 3, 4, 5, 6, 0];                // 月曜始まり
const SLOT = Array.from({ length: SLOTS }, (_, i) => SHOP.open + i * SHOP.step);
const zero = () => new Array<number>(SLOTS).fill(0);
const toCount = (v: string) => Math.min(MAX_NEED, Math.max(0, Math.floor(Number(v) || 0)));

export function NeedsPage({ onExpired }: { onExpired: () => void }) {
  const [needs, setNeeds] = useState<Needs | null>(null);
  const [dow, setDow] = useState(1);
  const [from, setFrom] = useState(17 * 60), [to, setTo] = useState(22 * 60), [count, setCount] = useState('2');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [err, setErr] = useState('');

  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.code === 'login') onExpired(); else setErr(message(e));
  }, [onExpired]);
  const load = useCallback(async () => { setErr(''); try { setNeeds((await api.needs()).needs); } catch (e) { fail(e); } }, [fail]);
  useEffect(() => { void load(); }, [load]);

  // 変わった曜日だけを1つずつ順に送る．送れなかった分は残しておき，次に送るときに一緒に送る
  const dirty = useRef<Needs>({});
  const sending = useRef(false);
  const flush = async () => {
    if (sending.current) return;
    sending.current = true; setState('saving'); setErr('');
    while (Object.keys(dirty.current).length) {
      const part = dirty.current; dirty.current = {};
      try { await api.saveNeeds(part); } catch (e) {
        dirty.current = { ...part, ...dirty.current };
        sending.current = false; setState('failed'); fail(e);
        return;
      }
    }
    sending.current = false; setState('saved');
  };
  const put = (patch: Needs) => {
    setNeeds(n => ({ ...n, ...patch }));
    dirty.current = { ...dirty.current, ...patch };
    void flush();
  };

  if (!needs) return (
    <main><p role="status">{err || '読み込んでいます…'}</p>
      {err && <button type="button" className="btn" onClick={() => { void load(); }}>もう一度つなぐ</button>}</main>
  );
  const now = needs[dow] ?? zero();
  const most = Math.max(3, ...now);
  const copyTo = (list: number[]) => put(Object.fromEntries(list.filter(d => d !== dow).map(d => [d, [...now]])));

  return (
    <main className="need">
      <h2 className="mem__title">必要人数</h2>
      <p className="support">その時間に何人いてほしいかを，曜日ごとに30分単位で決めます。シフト表に，足りない時間が出ます。祝日は日曜の人数で見ます。バイトの画面には出ません。</p>

      <div className="need__days" role="group" aria-label="曜日">
        {WEEK.map(d => (
          <button key={d} type="button" className={'need__day' + (d === 0 ? ' is-sun' : d === 6 ? ' is-sat' : '')} aria-pressed={d === dow}
            aria-label={DOW[d] + '曜日'} onClick={() => setDow(d)}>{DOW[d]}</button>
        ))}
      </div>

      <form className="need__fill" onSubmit={e => { e.preventDefault(); put({ [dow]: now.map((n, i) => (SLOT[i] >= from && SLOT[i] < to ? toCount(count) : n)) }); }}>
        <span className="field__box">
          <TimeSelect label="開始" value={from} min={SHOP.open} max={SHOP.close - SHOP.step} onChange={v => { setFrom(v); setTo(t => Math.max(t, v + SHOP.step)); }} />
          <span className="tilde" aria-hidden="true">–</span>
          <TimeSelect label="終了" value={to} min={SHOP.open + SHOP.step} max={SHOP.close} onChange={v => { setTo(v); setFrom(f => Math.min(f, v - SHOP.step)); }} />
        </span>
        <span className="field__box">
          <input className="input input--num" type="number" min="0" max={MAX_NEED} inputMode="numeric" required aria-label="人数" value={count} onChange={e => setCount(e.target.value)} />
          <span className="field__unit">人</span>
        </span>
        <button type="submit" className="btn btn--fill">この時間に入れる</button>
      </form>

      <ul className="need__grid" aria-label={DOW[dow] + '曜日の30分ごとの人数'}>
        {SLOT.map((m, i) => (
          <li key={m} className={'need__slot' + (now[i] ? '' : ' is-zero')}>
            <label><span>{toHM(m)}</span>
              <input className="input" type="number" min="0" max={MAX_NEED} inputMode="numeric" aria-label={toHM(m) + 'からの人数'} value={String(now[i])}
                onFocus={e => e.target.select()} onChange={e => put({ [dow]: now.map((n, k) => (k === i ? toCount(e.target.value) : n)) })} /></label>
            <i aria-hidden="true" style={{ width: (now[i] / most) * 100 + '%' }} />
          </li>
        ))}
      </ul>

      <div className="btn-row">
        <button type="button" className="btn" onClick={() => copyTo([1, 2, 3, 4, 5])}>{DOW[dow]}曜の人数を平日すべてに</button>
        <button type="button" className="btn" onClick={() => copyTo([6, 0])}>{DOW[dow]}曜の人数を土日に</button>
      </div>
      <p className={'need__state' + (state === 'failed' ? ' is-warn' : '')} role="status">
        {state === 'saving' ? '保存しています…' : state === 'saved' ? '保存しました。' : state === 'failed' ? 'まだ保存できていません。' + err : '変えると，すぐ保存されます。'}
        {state === 'failed' && <button type="button" className="btn btn--text" onClick={() => { void flush(); }}>もう一度保存する</button>}
      </p>
    </main>
  );
}
