// ログイン・最初の設定・暗証番号の変更．
import { useState, type FormEvent, type ReactNode } from 'react';
import { BrandMark } from '../components/icons';
import { api, message, type Me } from './api';

const PIN_HINT = '6〜12桁の数字。同じ数字だけ，連番は使えません。';

function Field({ label, hint, value, onChange, pin, autoComplete, autoFocus }: {
  label: string; hint?: string; value: string; onChange: (v: string) => void;
  pin?: boolean; autoComplete: string; autoFocus?: boolean;
}) {
  return (
    <label className="field field--block">
      <span className="field__label">{label}</span>
      <input className="input" type={pin ? 'password' : 'text'} inputMode={pin ? 'numeric' : undefined}
        autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus={autoFocus}
        maxLength={pin ? 12 : 30} autoComplete={autoComplete} value={value} onChange={e => onChange(e.target.value)} />
      {hint && <span className="support">{hint}</span>}
    </label>
  );
}

function Gate({ title, lead, action, onSubmit, children, foot }: {
  title: string; lead: string; action: string; onSubmit: () => Promise<void>; children: ReactNode; foot?: ReactNode;
}) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr('');
    try { await onSubmit(); } catch (x) { setErr(message(x)); }
    setBusy(false);
  };
  return (
    <main className="gate">
      <div className="brand"><BrandMark /><p className="brand__name">シフト希望ボード</p></div>
      <h1 className="gate__title">{title}</h1>
      <p className="gate__lead">{lead}</p>
      <form onSubmit={submit}>
        {children}
        <p className="msg is-err" role="alert">{err}</p>
        <button type="submit" className="btn btn--fill gate__go" disabled={busy}>{action}</button>
      </form>
      {foot}
    </main>
  );
}

export function Login({ onDone }: { onDone: (m: Me) => void }) {
  const [id, setId] = useState(''), [pin, setPin] = useState('');
  return (
    <Gate title="ログイン" lead="店から渡された ID と暗証番号を入れてください。" action="ログイン"
      onSubmit={async () => onDone((await api.login(id, pin)).member)}
      foot={<p className="support">暗証番号を忘れたときは，社員に再発行を頼んでください。</p>}>
      <Field label="ID" value={id} onChange={setId} autoComplete="username" autoFocus />
      <Field label="暗証番号" pin value={pin} onChange={setPin} autoComplete="current-password" />
    </Gate>
  );
}

export function Setup({ onDone }: { onDone: (m: Me) => void }) {
  const [id, setId] = useState('S01'), [name, setName] = useState(''), [pin, setPin] = useState('');
  return (
    <Gate title="最初の社員をつくる" lead="シフトを管理する人の ID です。バイトの ID は，このあと画面の中で追加します。" action="はじめる"
      onSubmit={async () => onDone((await api.setup(id, name, pin)).member)}>
      <Field label="ID" hint="半角の英数字2〜16文字。数字を1つ以上。" value={id} onChange={setId} autoComplete="username" />
      <Field label="名前" value={name} onChange={setName} autoComplete="name" autoFocus />
      <Field label="暗証番号" pin hint={PIN_HINT} value={pin} onChange={setPin} autoComplete="new-password" />
    </Gate>
  );
}

export function SetupElsewhere() {
  return (
    <main className="gate">
      <h1 className="gate__title">まだ準備中です</h1>
      <p className="gate__lead">最初の設定は，サーバーを動かしている PC で http://localhost:8787/ を開いて行ってください。</p>
    </main>
  );
}

export function ChangePin({ me, onDone, onCancel }: { me: Me; onDone: (m: Me) => void; onCancel?: () => void }) {
  const [cur, setCur] = useState(''), [next, setNext] = useState(''), [again, setAgain] = useState('');
  return (
    <Gate title="暗証番号を変える"
      lead={me.mustChange ? '渡された暗証番号は仮のものです。自分だけが知っている番号に変えてください。' : 'ほかの端末では，新しい番号でログインし直しになります。'}
      action="変える"
      onSubmit={async () => {
        if (next !== again) throw new Error('新しい暗証番号が2つの欄で違います。');
        onDone((await api.changePin(cur, next)).member);
      }}
      foot={onCancel && <button type="button" className="btn btn--text" onClick={onCancel}>変えずに戻る</button>}>
      <input type="text" autoComplete="username" value={me.id} readOnly hidden />
      <Field label={me.mustChange ? '渡された暗証番号' : '今の暗証番号'} pin value={cur} onChange={setCur} autoComplete="current-password" autoFocus />
      <Field label="新しい暗証番号" pin hint={PIN_HINT} value={next} onChange={setNext} autoComplete="new-password" />
      <Field label="新しい暗証番号（もう一度）" pin value={again} onChange={setAgain} autoComplete="new-password" />
    </Gate>
  );
}
