// バイト側．今までの入力画面（App）に，ID ごとの保存と提出をつなぐ．
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import App, { type StaffSlots } from '../App';
import type { AppState, Period } from '../core/types';
import { deserialize, initialState, serialize } from '../core/schema';
import { defaultPeriod, otherHalf, periodDays, periodLabel } from '../core/period';
import { buildRequest, parsePeriodId, periodId, type DayRanges } from '../core/roster';
import { loadSaved } from '../platform/storage';
import { Icon } from '../components/icons';
import { ApiError, api, message, type MyPeriod, type OpenPeriod } from './api';
import { DraftSaver, type SaveStatus } from './draftSaver';
import { SubmitPanel } from './SubmitPanel';
import { ConfirmedShift } from './ConfirmedShift';
import { AccountMenu, type AccountActions } from './ServerApp';

interface Boot { state: AppState; json: string | null; rev: number; open: OpenPeriod[]; leftover: string | null }

/** 新しい人の初期値．固定予定の既定値は作者の授業なので，サーバー版では空から始める */
const blank = (): AppState => ({ ...initialState(), fixedNg: [] });

/** 最初に開く半月：いつもの「提出対象」が受付中ならそれ．違えば，受付中で未提出のもの */
function firstPeriod(open: OpenPeriod[]): Period {
  const usual = defaultPeriod();
  if (open.some(o => o.id === periodId(usual))) return usual;
  const next = open.find(o => !o.submitted) ?? open[0];
  return (next && parsePeriodId(next.id)) || usual;
}

export function StaffApp({ account }: { account: AccountActions }) {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [err, setErr] = useState('');
  const { onExpired } = account;

  const load = useCallback(async (keep?: Period) => {
    setErr(''); setBoot(null);
    try {
      const [d, p] = await Promise.all([api.draft(), api.openPeriods()]);
      let state = blank();
      if (d.json) state = deserialize(d.json, state);
      setBoot({ state: { ...state, period: keep ?? firstPeriod(p.open) }, json: d.json, rev: d.rev, open: p.open, leftover: d.json ? null : loadSaved() });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'login') onExpired(); else setErr(message(e));
    }
  }, [onExpired]);
  useEffect(() => { void load(); }, [load]);
  const reload = useCallback((p: Period) => { void load(p); }, [load]);

  if (err) return (
    <main className="gate"><p className="msg is-err" role="alert">{err}</p>
      <button type="button" className="btn" onClick={() => { void load(); }}>もう一度つなぐ</button></main>
  );
  if (!boot) return <p className="gate" role="status">読み込んでいます…</p>;
  return <StaffBoard boot={boot} account={account} onReload={reload} />;
}

const CHIP: Record<SaveStatus, string> = {
  saved: '自分の ID に自動保存', saving: '保存しています…', offline: 'まだ保存できていません。つながり次第送ります',
  conflict: '保存を止めました', login: '保存を止めました',
};

/** サーバーに置く下書き．どの半月を見ていたかは端末ごとのことなので含めない（見るだけで別の端末と食い違わせない） */
const forServer = (json: string) => JSON.stringify({ ...JSON.parse(json), period: null });

const workDays = (s?: DayRanges) => s && Object.values(s).filter(r => r.length).length;

function StaffBoard({ boot, account, onReload }: { boot: Boot; account: AccountActions; onReload: (p: Period) => void }) {
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [period, setPeriod] = useState(boot.state.period);
  const [info, setInfo] = useState<MyPeriod | null>(null);
  const [other, setOther] = useState<MyPeriod | null>(null);   // 同じ月のもう半分（交通費の日数に使う）
  const [infoErr, setInfoErr] = useState('');
  const [open, setOpen] = useState(boot.open);
  const [leftover, setLeftover] = useState(boot.leftover);

  const { onExpired, settle } = account;
  const saver = useRef<DraftSaver | null>(null);
  // 開いた時点の内容を「保存済み」とみなし，見ただけでは保存しに行かない
  saver.current ??= new DraftSaver(api.saveDraft, setStatus, boot.rev, forServer(serialize(boot.state)));

  useEffect(() => {
    const s = saver.current!;
    const leave = () => { void s.flush(true); };
    settle.current = () => s.flush();
    const warn = (e: BeforeUnloadEvent) => { if (s.unsaved) { void s.flush(true); e.preventDefault(); } };
    window.addEventListener('pagehide', leave);
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('pagehide', leave); window.removeEventListener('beforeunload', warn); settle.current = null; leave(); s.stop(); };
  }, [settle]);

  const pid = periodId(period);
  const pidNow = useRef(pid); pidNow.current = pid;
  const refresh = useCallback(async () => {
    try {
      const v = await api.myPeriod(pid);
      const o = v.confirmed ? await api.myPeriod(periodId(otherHalf(parsePeriodId(pid)!))).catch(() => null) : null;
      if (pidNow.current !== pid) return;          // 切り替えたあとに届いた前の半月の返事は捨てる
      setInfo(v); setOther(o); setInfoErr('');
    } catch (e) {
      if (pidNow.current !== pid) return;
      if (e instanceof ApiError && e.code === 'login') onExpired(); else setInfoErr(message(e));
    }
  }, [pid, onExpired]);
  useEffect(() => {
    setInfo(null);
    void refresh();
    window.addEventListener('focus', refresh);     // 公開や締切の変更を，画面に戻ったときに拾う
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  // 別の端末で入力が進んでいたら，こちらに未保存の変更がないときだけ読み直す
  useEffect(() => {
    const check = async () => {
      const s = saver.current!;
      if (s.unsaved) return;
      try { if ((await api.draft()).rev > s.revision && !s.unsaved) onReload(parsePeriodId(pidNow.current)!); } catch { /* 次に戻ったときに確かめる */ }
    };
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [onReload]);
  const shown = info?.periodId === pid ? info : null;   // 切り替え直後に前の半月の状態を出さない

  const slots: StaffSlots = {
    initial: boot.state,
    onChange: json => saver.current!.push(forServer(json)),
    onPeriod: setPeriod,
    confirmed: shown?.confirmed?.shifts,
    submitted: shown?.request?.shifts,
    otherDays: { submitted: workDays(other?.request?.shifts), confirmed: workDays(other?.confirmed?.shifts) },
    header: <AccountMenu account={account} />,
    chip: { text: CHIP[status], bad: status !== 'saved' && status !== 'saving' },
    top: (st, load) => (
      <>
        {(status === 'conflict' || status === 'login') && (
          <section className="submit is-warn">
            <div className="submit__text">
              <p className="submit__state" role="alert"><Icon name="alert" />
                {status === 'conflict' ? '別の端末で入力が更新されています' : 'ログインの期限が切れました'}</p>
              <p className="submit__sub">この画面での直前の変更は保存されていません。必要なら書き留めてから読み直してください。</p>
            </div>
            <button type="button" className="btn" onClick={() => (status === 'conflict' ? onReload(period) : onExpired())}>
              {status === 'conflict' ? '読み直す' : 'ログインし直す'}</button>
          </section>
        )}
        {leftover && (
          <section className="submit">
            <div className="submit__text">
              <p className="submit__state">この端末に，前の入力が残っています</p>
              <p className="submit__sub">ログインなしで使っていたときの希望・固定予定・給料の設定です。自分のものなら取り込めます。</p>
            </div>
            <div className="btn-row">
              <button type="button" className="btn btn--text" onClick={() => setLeftover(null)}>取り込まない</button>
              <button type="button" className="btn" onClick={() => { load(leftover); setLeftover(null); }}>取り込む</button>
            </div>
          </section>
        )}
        {shown?.confirmed && (
          <ConfirmedShift period={st.period} days={periodDays(st.period)} shifts={shown.confirmed.shifts}
            publishedAt={shown.confirmed.publishedAt} request={shown.request} />
        )}
      </>
    ),
    submit: st => {
      const others = open.filter(o => !o.submitted && o.id !== pid).map(o => parsePeriodId(o.id)).filter((p): p is Period => !!p);
      return (
        <>
          <SubmitBox st={st} info={shown} error={infoErr} onRetry={() => { void refresh(); }}
            onDone={(v, r) => { if (pidNow.current === v.periodId) setInfo({ ...v, request: r }); setOpen(l => l.map(o => (o.id === v.periodId ? { ...o, submitted: true } : o))); }} />
          {others.length > 0 && <p className="hint">ほかに未提出の半月があります：{others.map(periodLabel).join('、')}</p>}
        </>
      );
    },
  };
  return <App staff={slots} />;
}

function SubmitBox({ st, info, error, onRetry, onDone }: {
  st: AppState; info: MyPeriod | null; error: string; onRetry: () => void;
  onDone: (v: MyPeriod, r: NonNullable<MyPeriod['request']>) => void;
}) {
  const current = useMemo(() => buildRequest(periodDays(st.period), st.shifts, st.offDays), [st]);
  return (
    <SubmitPanel info={info} error={error} current={current} onRetry={onRetry}
      onSubmit={async r => {
        const { submittedAt } = await api.submit(info!.periodId, r);
        onDone(info!, { ...r, submittedAt });
      }} />
  );
}
