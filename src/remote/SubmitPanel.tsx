// 提出の状態と提出ボタン．入力の前（上）と後（下）の2か所に同じものを出す．
import { useState } from 'react';
import { Icon } from '../components/icons';
import { fmtWhen } from '../core/when';
import { sameRequest, type Request } from '../core/roster';
import { message, type MyPeriod } from './api';

interface Props {
  info: MyPeriod | null;           // null は読み込み中
  error: string;
  current: Request;
  onSubmit: (r: Request) => Promise<void>;
  onRetry: () => void;
}

export function SubmitPanel({ info, error, current, onSubmit, onRetry }: Props) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  if (error) return (
    <section className="submit is-warn" aria-label="提出">
      <p className="submit__state"><Icon name="alert" />{error}</p>
      <button type="button" className="btn" onClick={onRetry}>読み直す</button>
    </section>
  );
  if (!info) return <section className="submit" aria-label="提出"><p className="submit__sub">提出の状態を確かめています…</p></section>;

  const done = info.request;
  const changed = !!done && !sameRequest(done, current);
  const empty = Object.keys(current.shifts).length === 0;
  const go = async () => {
    if (empty && !confirmEmpty) { setConfirmEmpty(true); return; }
    setBusy(true); setErr('');
    try { await onSubmit(current); setConfirmEmpty(false); } catch (e) { setErr(message(e)); }
    setBusy(false);
  };

  let tone = '', state: string, sub: string, action = '';
  if (info.deadline === null) {
    state = 'この半月の受付はまだ始まっていません';
    sub = '先に入力しておけます。内容は自動で保存されます。';
  } else if (!info.open) {
    tone = done && !changed ? 'is-done' : 'is-warn';
    state = done ? '受付は終わりました（提出済み）' : '受付は終わりました（未提出）';
    sub = done && !changed ? fmtWhen(done.submittedAt) + ' に出した内容で受け付けています。'
      : done ? '提出後の変更は店に届いていません。社員に直接伝えてください。' : '入れる日がある場合は，社員に直接伝えてください。';
  } else if (!done) {
    state = 'まだ提出していません'; sub = '締切 ' + fmtWhen(info.deadline); action = '店に提出する';
  } else if (changed) {
    tone = 'is-warn'; state = '提出したあとに変更があります';
    sub = 'まだ店には届いていません。締切 ' + fmtWhen(info.deadline); action = '出し直す';
  } else {
    tone = 'is-done'; state = '提出済み'; sub = fmtWhen(done.submittedAt) + ' に提出。' + fmtWhen(info.deadline) + ' まで出し直せます。';
  }

  return (
    <section className={'submit ' + tone} aria-label="提出">
      <div className="submit__text">
        <p className="submit__state" role="status">{tone && <Icon name={tone === 'is-done' ? 'check' : 'alert'} />}{state}</p>
        <p className="submit__sub">{sub}</p>
        {confirmEmpty && action && <p className="submit__sub is-err">希望が1件もありません。「入れる日なし」として出しますか。</p>}
        {err && <p className="submit__sub is-err" role="alert">{err}</p>}
      </div>
      {action && (
        <button type="button" className="btn btn--fill" disabled={busy} onClick={() => { void go(); }}>
          {empty && confirmEmpty ? '入れる日なしで出す' : action}
        </button>
      )}
    </section>
  );
}
